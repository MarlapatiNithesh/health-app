import { logger } from '../../logger.js';

const DISTANCE_KM = (lat1, lng1, lat2, lng2) => {
  if ([lat1, lng1, lat2, lng2].some((v) => v == null || !Number.isFinite(Number(v)))) return null;
  const toRad = (d) => (Number(d) * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2
    + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return Math.round(R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)) * 10) / 10;
};

/**
 * Resolves Indian formulary pricing (PMBJP + CDSCO schedule), formats full-basket
 * ordering links (Tata 1mg, Apollo Pharmacy, PMBJP Jan Aushadhi, Nearby Chemists),
 * and discovers nearby medical stores around the patient's saved delivery address.
 */
export class PharmacyFulfillmentService {
  constructor(pool, { mapplsKey = process.env.MAPPLS_REST_KEY || null, googlePlacesKey = process.env.GOOGLE_PLACES_API_KEY || null } = {}) {
    this.pool = pool;
    this.mapplsKey = mapplsKey;
    this.googlePlacesKey = googlePlacesKey;
  }

  async lookupFormulary(medicineNames = []) {
    if (!this.pool || !medicineNames.length) return new Map();
    const cleaned = [...new Set(medicineNames.map((n) => String(n || '').trim().toLowerCase()).filter(Boolean))];
    if (!cleaned.length) return new Map();

    try {
      const { rows } = await this.pool.query(
        `SELECT generic_name AS "genericName",
                brand_names AS "brandNames",
                jan_aushadhi_code AS "janAushadhiCode",
                jan_aushadhi_name AS "janAushadhiName",
                jan_aushadhi_mrp_inr::float8 AS "janAushadhiMrpInr",
                cdsco_schedule AS "cdscoSchedule",
                red_flag_warnings AS "redFlagWarnings",
                standard_duration_days AS "standardDurationDays"
           FROM indian_medicines`,
      );

      const map = new Map();
      for (const reqName of cleaned) {
        const hit = rows.find((r) => {
          const gen = String(r.genericName || '').toLowerCase();
          const brands = Array.isArray(r.brandNames) ? r.brandNames.map((b) => String(b).toLowerCase()) : [];
          return reqName.includes(gen) || gen.includes(reqName) || brands.some((b) => reqName.includes(b) || b.includes(reqName));
        });
        if (hit) map.set(reqName, hit);
      }
      return map;
    } catch (err) {
      logger.warn('[PharmacyFulfillment] formulary lookup skipped', { err: err.message });
      return new Map();
    }
  }

  async enrichMedicines(medicines = [], { patientName = 'Family Member', address = null, prescriptionUrl = null } = {}) {
    const names = medicines.map((m) => m.name);
    const formulary = await this.lookupFormulary(names);

    return medicines.map((m) => {
      const key = String(m.name || '').trim().toLowerCase();
      const match = formulary.get(key) ?? null;
      const schedule = m.cdscoSchedule || match?.cdscoSchedule || 'OTC';
      const genericName = m.genericName || match?.janAushadhiName || match?.genericName || m.name;
      const janMrp = match?.janAushadhiMrpInr ?? m.estimatedJanAushadhiPriceInr ?? null;
      const brandMrp = m.estimatedBrandPriceInr ?? (janMrp ? Math.round(janMrp * 3.5) : null);
      const queryName = encodeURIComponent(m.name || genericName || '');
      const pincodeQuery = address?.pincode ? `&pincode=${encodeURIComponent(address.pincode)}` : '';

      return {
        ...m,
        genericName,
        janAushadhiGeneric: genericName,
        janAushadhiCode: match?.janAushadhiCode ?? m.janAushadhiCode ?? null,
        estimatedJanAushadhiPriceInr: janMrp,
        estimatedBrandPriceInr: brandMrp,
        formularyMatched: Boolean(match),
        cdscoSchedule: schedule,
        requiresPrescription: schedule === 'Schedule H' || schedule === 'Schedule H1',
        teleOrderBlocked: schedule === 'Schedule X',
        packQuantity: m.packQuantity ?? 1,
        unitsPerPack: m.unitsPerPack ?? 10,
        links: {
          oneMg: `https://www.1mg.com/search/all?name=${queryName}${pincodeQuery}`,
          apollo: `https://www.apollopharmacy.in/search-medicines/${queryName}`,
          janAushadhiLocator: 'https://janaushadhi.gov.in/KendraDetails.aspx',
          whatsappChemist: this.buildBasketWhatsAppUrl(null, {
            patientName,
            address,
            medicines: [m],
            prescriptionUrl,
          }),
        },
      };
    });
  }

  formatAddressText(address) {
    if (!address) return null;
    const parts = [
      address.recipientName ? `Recipient: ${address.recipientName}` : null,
      address.recipientPhone ? `Phone: ${address.recipientPhone}` : null,
      [address.line1, address.line2, address.landmark].filter(Boolean).join(', '),
      [address.city, address.state, address.pincode].filter(Boolean).join(', '),
      address.deliveryInstructions ? `Note: ${address.deliveryInstructions}` : null,
    ].filter(Boolean);
    return parts.join('\n');
  }

  buildBasketWhatsAppUrl(storePhone, { patientName = 'Patient', address = null, medicines = [], prescriptionUrl = null } = {}) {
    const medLines = medicines.map((m, idx) => {
      const qty = m.packQuantity ?? 1;
      const dose = m.dosage ? ` (${m.dosage})` : '';
      const gen = m.useGenericSubstitute && m.janAushadhiGeneric ? ` [Generic: ${m.janAushadhiGeneric}]` : '';
      return `${idx + 1}. ${m.name}${dose}${gen} — ${qty} pack${qty > 1 ? 's' : ''}`;
    }).join('\n');

    const addressBlock = this.formatAddressText(address) || 'Delivery Address: Patient home address (please confirm on call)';
    const mapsPin = address?.lat != null && address?.lng != null
      ? `\nMap Pin: https://www.google.com/maps?q=${address.lat},${address.lng}`
      : '';
    const rxLine = prescriptionUrl ? `\nPrescription Link: ${prescriptionUrl}` : '';

    const text = [
      `Hello, please arrange medicine delivery for *${patientName}*:`,
      '',
      medLines,
      '',
      addressBlock + mapsPin + rxLine,
      '',
      'Please share total amount, availability & expected delivery time. Thank you!',
    ].join('\n');

    const cleanPhone = String(storePhone || '').replace(/[^0-9]/g, '');
    const target = cleanPhone ? cleanPhone : '';
    return `https://wa.me/${target}?text=${encodeURIComponent(text)}`;
  }

  buildClipboardBasket({ patientName = 'Patient', address = null, medicines = [] } = {}) {
    const lines = [
      `Medicines for ${patientName}${address?.pincode ? ` (Pincode: ${address.pincode})` : ''}:`,
      ...medicines.map((m) => `- ${m.name}${m.dosage ? ` ${m.dosage}` : ''} x ${m.packQuantity ?? 1} pack`),
    ];
    if (address) {
      lines.push('', this.formatAddressText(address));
    }
    return lines.join('\n');
  }

  async getLatestPatientPrescription(patientId) {
    if (!this.pool || !patientId) return null;
    try {
      const { rows } = await this.pool.query(
        `SELECT id, title, document_date::text AS "documentDate", file_url AS "fileUrl"
           FROM health_documents
          WHERE patient_id = $1 AND deleted_at IS NULL
            AND doc_type = 'prescription'
          ORDER BY document_date DESC NULLS LAST, created_at DESC
          LIMIT 1`,
        [patientId],
      );
      return rows[0] ?? null;
    } catch {
      return null;
    }
  }

  /**
   * Discovers nearby medical stores, Apollo outlets & Jan Aushadhi Kendras around
   * the patient's saved coordinates/pincode, always putting saved favorite chemists first.
   */
  async discoverNearbyStores({ preferredStores = [], lat = null, lng = null, pincode = null, radiusMeters = 4000 } = {}) {
    const saved = preferredStores.map((s) => ({
      id: s.id,
      storeName: s.storeName,
      storeType: s.storeType,
      phone: s.phone ?? null,
      whatsappNumber: s.whatsappNumber ?? s.phone ?? null,
      address: s.address ?? null,
      pincode: s.pincode ?? pincode ?? null,
      lat: s.lat != null ? Number(s.lat) : null,
      lng: s.lng != null ? Number(s.lng) : null,
      distanceKm: DISTANCE_KM(lat, lng, s.lat, s.lng),
      isFavorite: Boolean(s.isFavorite),
      source: 'saved',
    }));

    let discovered = [];

    if (lat != null && lng != null && this.googlePlacesKey) {
      discovered = await this.#fetchGooglePlacesPharmacies(lat, lng, radiusMeters).catch(() => []);
    } else if (lat != null && lng != null) {
      discovered = await this.#fetchOverpassPharmacies(lat, lng, radiusMeters).catch(() => []);
    }

    const existingNames = new Set(saved.map((s) => s.storeName.toLowerCase()));
    const merged = [
      ...saved,
      ...discovered
        .filter((d) => !existingNames.has(d.storeName.toLowerCase()))
        .map((d) => ({ ...d, distanceKm: DISTANCE_KM(lat, lng, d.lat, d.lng) }))
        .sort((a, b) => (a.distanceKm ?? 99) - (b.distanceKm ?? 99))
        .slice(0, 12),
    ];

    return {
      provider: this.googlePlacesKey ? 'google_places' : this.mapplsKey ? 'mappls' : 'openstreetmap_overpass',
      coordinatesUsed: lat != null && lng != null ? { lat: Number(lat), lng: Number(lng) } : null,
      pincode: pincode ?? null,
      stores: merged,
    };
  }

  async #fetchGooglePlacesPharmacies(lat, lng, radiusMeters) {
    const url = `https://maps.googleapis.com/maps/api/place/nearbysearch/json?location=${lat},${lng}&radius=${radiusMeters}&type=pharmacy&key=${encodeURIComponent(this.googlePlacesKey)}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3500);
    try {
      const res = await fetch(url, { signal: controller.signal });
      if (!res.ok) return [];
      const data = await res.json();
      return (data.results || []).map((place) => {
        const lower = String(place.name || '').toLowerCase();
        const storeType = lower.includes('apollo') ? 'apollo'
          : (lower.includes('aushadhi') || lower.includes('pmbjp')) ? 'jan_aushadhi'
            : 'local_chemist';
        return {
          externalPlaceId: place.place_id,
          storeName: place.name,
          storeType,
          address: place.vicinity || place.formatted_address || null,
          lat: place.geometry?.location?.lat ?? null,
          lng: place.geometry?.location?.lng ?? null,
          isOpenNow: place.opening_hours?.open_now ?? null,
          isFavorite: false,
          source: 'google_places',
        };
      });
    } finally {
      clearTimeout(timer);
    }
  }

  async #fetchOverpassPharmacies(lat, lng, radiusMeters) {
    const query = `[out:json][timeout:4];(node["amenity"="pharmacy"](around:${radiusMeters},${lat},${lng});way["amenity"="pharmacy"](around:${radiusMeters},${lat},${lng}););out center 12;`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3500);
    try {
      const res = await fetch('https://overpass-api.de/api/interpreter', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: `data=${encodeURIComponent(query)}`,
        signal: controller.signal,
      });
      if (!res.ok) return [];
      const data = await res.json();
      return (data.elements || []).map((el) => {
        const tags = el.tags || {};
        const name = tags.name || 'Local Medical Store';
        const lower = name.toLowerCase();
        const storeType = lower.includes('apollo') ? 'apollo'
          : (lower.includes('aushadhi') || lower.includes('pmbjp')) ? 'jan_aushadhi'
            : 'local_chemist';
        const phone = tags.phone || tags['contact:phone'] || tags['contact:mobile'] || null;
        return {
          externalPlaceId: `osm:${el.type}:${el.id}`,
          storeName: name,
          storeType,
          phone,
          whatsappNumber: tags['contact:whatsapp'] || phone,
          address: [tags['addr:housenumber'], tags['addr:street'], tags['addr:suburb'], tags['addr:city'], tags['addr:postcode']].filter(Boolean).join(', ') || null,
          pincode: tags['addr:postcode'] || null,
          lat: el.lat ?? el.center?.lat ?? null,
          lng: el.lon ?? el.center?.lon ?? null,
          isFavorite: false,
          source: 'openstreetmap',
        };
      });
    } finally {
      clearTimeout(timer);
    }
  }
}
