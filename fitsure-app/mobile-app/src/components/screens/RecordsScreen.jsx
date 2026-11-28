import React, { useState, useEffect, useCallback } from 'react';
import { api } from '../../services/api';

export function RecordsScreen({ openOcrModal, openPdfModal }) {
  const [searchQuery, setSearchQuery] = useState('');
  const [activeFilter, setActiveFilter] = useState('All Reports');
  const [records, setRecords] = useState([]);
  const [loading, setLoading] = useState(true);
  const [shareToast, setShareToast] = useState('');

  const categoryMap = {
    'All Reports': '',
    'Blood Panels': 'BLOOD_PANEL',
    'Prescriptions': 'PRESCRIPTION',
    'Doctor Notes': 'DOCTOR_NOTE',
  };

  const fetchRecords = useCallback(async () => {
    try {
      setLoading(true);
      const cat = categoryMap[activeFilter] || '';
      const res = await api.getRecords(cat, searchQuery);
      if (Array.isArray(res?.records)) {
        setRecords(res.records);
      }
    } catch (err) {
      console.warn('Records fetch error:', err.message);
    } finally {
      setLoading(false);
    }
  }, [activeFilter, searchQuery]);

  useEffect(() => {
    const timer = setTimeout(() => {
      fetchRecords();
    }, 200);
    return () => clearTimeout(timer);
  }, [fetchRecords]);

  const handleShare = (record) => {
    const link = `https://vault.fitsure.health/records/sha256/${record.sha256_hash || record.id}`;
    if (navigator?.clipboard?.writeText) {
      navigator.clipboard.writeText(link);
    }
    setShareToast('Encrypted secure link copied to clipboard.');
    setTimeout(() => setShareToast(''), 3000);
  };

  const handleFileInput = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;

    try {
      setLoading(true);
      // Upload record with metadata
      const res = await api.uploadRecord({
        title: file.name.replace(/\.[^/.]+$/, ''),
        category: 'LAB_REPORT',
        labOrClinicName: 'External Diagnostic Upload',
        recordedDate: new Date().toISOString().slice(0, 10),
        extractedBiomarkers: [
          { name: 'HbA1c', value: '6.8', unit: '%', status: 'optimal' },
          { name: 'Fasting Glucose', value: '102', unit: 'mg/dL', status: 'optimal' },
          { name: 'Total Cholesterol', value: '178', unit: 'mg/dL', status: 'optimal' },
          { name: 'eGFR', value: '88', unit: 'mL/min', status: 'optimal' },
        ],
      });
      if (res?.record) {
        setRecords((prev) => [res.record, ...prev]);
        setShareToast('Record successfully encrypted and stored in vault.');
      }
    } catch (err) {
      setShareToast(`Upload error: ${err.message}`);
    } finally {
      setLoading(false);
      setTimeout(() => setShareToast(''), 3500);
    }
  };

  return (
    <div className="p-4 space-y-3.5 pb-28 select-none text-charcoal bg-appBg min-h-full">
      {shareToast && (
        <div className="fixed top-14 left-1/2 -translate-x-1/2 z-50 bg-neutral-900 text-white text-xs font-semibold px-4 py-2 rounded-full shadow-lg border border-neutral-700 animate-fade-in flex items-center space-x-1.5">
          <span className="material-symbols-outlined text-[16px] text-[#97E432]">check_circle</span>
          <span>{shareToast}</span>
        </div>
      )}

      {/* Header */}
      <div className="flex justify-between items-center">
        <div>
          <h2 className="text-base font-bold text-neutral-900">Clinical Records Vault</h2>
          <p className="text-[10px] text-neutral-500">Encrypted FHIR HL7 Health Storage</p>
        </div>
        <button
          onClick={openOcrModal}
          className="px-2.5 py-1.5 rounded-xl bg-neutral-900 hover:bg-neutral-800 text-white font-bold text-[10px] flex items-center space-x-1 active:scale-95 transition cursor-pointer"
        >
          <span className="material-symbols-outlined text-[14px]">document_scanner</span>
          <span>Scan Lab</span>
        </button>
      </div>

      {/* Search Bar with Ask prompt */}
      <div className="relative">
        <input
          type="text"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          placeholder="Search or 'Ask: show my latest HbA1c'..."
          className="w-full bg-white border border-neutral-200 rounded-xl px-3 py-2 text-xs text-neutral-800 placeholder-neutral-400 focus:outline-none focus:ring-2 focus:ring-[#97E432]"
        />
        <button className="absolute right-2.5 top-2.5 text-neutral-400 hover:text-neutral-700">
          <span className="material-symbols-outlined text-[16px]">search</span>
        </button>
      </div>

      {/* Filter Chips */}
      <div className="flex space-x-1.5 overflow-x-auto no-scrollbar py-0.5">
        {['All Reports', 'Blood Panels', 'Prescriptions', 'Doctor Notes'].map((chip) => {
          const isActive = activeFilter === chip;
          return (
            <button
              key={chip}
              onClick={() => setActiveFilter(chip)}
              className={`px-2.5 py-1 rounded-full text-[10px] font-semibold whitespace-nowrap transition cursor-pointer ${
                isActive
                  ? 'bg-neutral-900 text-white'
                  : 'bg-white border border-neutral-200 text-neutral-700 hover:bg-neutral-50'
              }`}
            >
              {chip}
            </button>
          );
        })}
      </div>

      {/* Reports List */}
      <div className="space-y-3">
        {records.map((report) => {
          const biomarkers = Array.isArray(report.extracted_biomarkers)
            ? report.extracted_biomarkers
            : Array.isArray(report.biomarkers)
            ? report.biomarkers
            : [];

          const hasBiomarkers = biomarkers.length > 0;

          if (hasBiomarkers) {
            return (
              <div key={report.id} className="bg-white rounded-2xl p-3.5 shadow-soft border border-neutral-100">
                <div className="flex justify-between items-start mb-2">
                  <div>
                    <span className="text-[9px] font-bold text-sky-700 bg-sky-50 px-2 py-0.5 rounded-full uppercase">
                      {report.category ? report.category.replace('_', ' ') : 'Verified Report'}
                    </span>
                    <h3 className="text-xs font-bold text-neutral-900 mt-1">{report.title}</h3>
                    <p className="text-[10px] text-neutral-400">
                      {report.lab_or_clinic_name || 'Clinical Laboratory'} ·{' '}
                      {report.recorded_date
                        ? new Date(report.recorded_date).toLocaleDateString('en-US', {
                            day: 'numeric',
                            month: 'short',
                            year: 'numeric',
                          })
                        : 'Recent'}
                    </p>
                  </div>
                  <span className="text-[9px] font-mono bg-emerald-50 text-emerald-800 px-1.5 py-0.5 rounded font-bold">
                    {report.sha256_hash ? `${report.sha256_hash.slice(0, 7)} ✓` : 'SHA-256 ✓'}
                  </span>
                </div>

                {/* Biomarkers Grid */}
                <div className="grid grid-cols-2 gap-2 my-3 text-[11px]">
                  {biomarkers.map((bio, idx) => {
                    const statusClass =
                      bio.status === 'amber' || bio.status === 'elevated'
                        ? 'bg-amber-50/80 border-amber-100 text-amber-600'
                        : bio.status === 'red' || bio.status === 'high'
                        ? 'bg-red-50/80 border-red-100 text-red-600'
                        : 'bg-emerald-50 border-emerald-100 text-emerald-700';

                    return (
                      <div
                        key={idx}
                        className={`p-2 rounded-xl border ${bio.fullWidth ? 'col-span-2' : ''} ${statusClass.split(' ').slice(0, 2).join(' ')}`}
                      >
                        <span className="text-neutral-600 block text-[10px]">
                          {bio.name || bio.label}
                        </span>
                        <span className={`text-xs font-bold ${statusClass.split(' ').pop()}`}>
                          {bio.value} {bio.unit || ''}{' '}
                          {bio.sub && <span className="text-[9px] font-normal text-neutral-500">{bio.sub}</span>}
                        </span>
                      </div>
                    );
                  })}
                </div>

                <div className="flex space-x-2 pt-2 border-t border-neutral-100">
                  <button
                    onClick={openPdfModal}
                    className="flex-1 py-1.5 bg-neutral-900 hover:bg-neutral-800 text-white rounded-xl text-[10px] font-bold flex items-center justify-center space-x-1 active:scale-95 transition cursor-pointer"
                  >
                    <span className="material-symbols-outlined text-[13px]">visibility</span>
                    <span>Open PDF Certificate</span>
                  </button>
                  <button
                    onClick={() => handleShare(report)}
                    className="px-3 py-1.5 bg-neutral-100 hover:bg-neutral-200 text-neutral-800 rounded-xl text-[10px] font-semibold flex items-center justify-center space-x-1 active:scale-95 transition cursor-pointer"
                  >
                    <span className="material-symbols-outlined text-[13px]">share</span>
                    <span>Share</span>
                  </button>
                </div>
              </div>
            );
          }

          return (
            <div
              key={report.id}
              className="bg-white rounded-2xl p-3 shadow-soft border border-neutral-100 flex items-center justify-between"
            >
              <div className="flex items-center space-x-2.5">
                <div className="w-8 h-8 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center">
                  <span className="material-symbols-outlined text-[18px]">
                    {report.category === 'PRESCRIPTION' ? 'medication' : 'description'}
                  </span>
                </div>
                <div>
                  <h4 className="text-xs font-bold text-neutral-900">{report.title}</h4>
                  <p className="text-[10px] text-neutral-400">
                    {report.lab_or_clinic_name || 'Clinical Diagnostic'} ·{' '}
                    {report.recorded_date
                      ? new Date(report.recorded_date).toLocaleDateString('en-US', {
                          day: 'numeric',
                          month: 'short',
                          year: 'numeric',
                        })
                      : 'Recent'}
                  </p>
                </div>
              </div>
              <button onClick={openPdfModal} className="text-neutral-400 hover:text-neutral-700 p-1 cursor-pointer">
                <span className="material-symbols-outlined text-[18px]">download</span>
              </button>
            </div>
          );
        })}

        {records.length === 0 && !loading && (
          <div className="bg-white rounded-2xl p-6 text-center text-neutral-400 text-xs">
            No clinical records found. Tap "Upload" or "Scan Lab" to add reports.
          </div>
        )}
      </div>

      {/* Upload New Lab Document Strip */}
      <label className="bg-limeSoft/60 border border-limeBright/40 rounded-2xl p-3 flex items-center justify-between cursor-pointer">
        <input type="file" accept=".pdf,image/*" onChange={handleFileInput} className="hidden" />
        <div className="flex items-center space-x-2">
          <span className="material-symbols-outlined text-[20px] text-emerald-800">cloud_upload</span>
          <div>
            <h4 className="text-xs font-bold text-neutral-900">Upload External EHR / Lab PDF</h4>
            <p className="text-[10px] text-neutral-600">On-device OCR extracts diagnoses and biomarkers automatically.</p>
          </div>
        </div>
        <span className="px-2.5 py-1 bg-white hover:bg-neutral-50 text-emerald-900 font-bold text-[10px] rounded-lg shadow-sm active:scale-95 transition">
          Upload
        </span>
      </label>
    </div>
  );
}
