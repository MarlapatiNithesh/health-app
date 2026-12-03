import React, { useState } from 'react';
import { api, DATA_CHANGED_EVENT } from '../../services/api';
import { pickMedia } from '../../native/nativeMedia';
import PrescriptionCard, { prescriptionFromReading } from '../records/PrescriptionCard';

const TYPES = [
  { key: '', label: 'Let FitSure decide' },
  { key: 'lab_report', label: 'Lab report' },
  { key: 'prescription', label: 'Prescription' },
  { key: 'doctor_note', label: 'Doctor note' },
  { key: 'discharge_summary', label: 'Hospital summary' },
  { key: 'imaging', label: 'Scan / X-ray' },
];

// Add a report: take a photo, choose one from the gallery, or choose a PDF. The server reads it (handwriting too),
// saves it to My Records, and for a prescription asks which medicines the person really takes.
export function OcrScannerModal({ isOpen, onClose, onImportSuccess, onAddMedicine }) {
  const [docType, setDocType] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(null); // { doc, row, processing }

  if (!isOpen) return null;

  const reset = () => { setSaved(null); setError(''); };
  const close = () => { reset(); setBusy(false); onClose(); };
  const changed = () => window.dispatchEvent(new CustomEvent(DATA_CHANGED_EVENT, { detail: { endpoint: 'documents', method: 'POST' } }));

  const choose = async (kind) => {
    setError('');
    let file;
    try {
      file = await pickMedia(kind);
    } catch (err) {
      setError(err.code === 'denied'
        ? 'The camera is off for FitSure. Please allow it: Phone Settings › Apps › FitSure › Permissions › Camera.'
        : (err.message || 'Could not open it.'));
      return;
    }
    if (!file) return;
    setBusy(true);
    try {
      const doc = (await api.uploadDocument(file, docType || undefined, { background: true }))?.document;
      const inBg = Boolean(doc?.processingInBackground || doc?.extractionStatus === 'processing');
      let row = null;
      if (doc?.id && !inBg) {
        try { row = await api.getRecordsReading(doc.id); } catch { /* saved paper is still fine */ }
      }
      setSaved({ doc, row, processing: inBg });
      changed();
      onImportSuccess?.(doc);

      if (doc?.id && inBg) {
        let attempts = 0;
        const pollBg = async () => {
          attempts += 1;
          try {
            const latestRow = await api.getRecordsReading(doc.id);
            const status = latestRow?.extractionStatus || latestRow?.status;
            if (latestRow && status !== 'processing') {
              setSaved({
                doc: {
                  ...doc,
                  summary: latestRow.summary || doc.summary,
                  extractionStatus: status,
                  errorCode: latestRow.errorCode || doc.errorCode,
                  isDuplicate: Boolean(latestRow.isDuplicate || doc.isDuplicate),
                },
                row: latestRow,
                processing: false,
              });
              changed();
              return;
            }
          } catch {}
          if (attempts < 24) {
            setTimeout(pollBg, 2500);
          } else {
            setSaved((prev) => (prev ? { ...prev, processing: false, timedOut: true } : prev));
            changed();
          }
        };
        setTimeout(pollBg, 2500);
      }
    } catch (err) {
      setError(err?.message || 'The report could not be saved. Please try a clearer photo or a PDF.');
    } finally {
      setBusy(false);
    }
  };

  const row = saved?.row;
  const isRx = row && row.kind !== 'lab_report' && ((row.reading?.medicines?.length ?? 0) > 0 || (row.reading?.testsAdvised?.length ?? 0) > 0);
  const labs = row?.reading?.labResults?.filter((l) => l.value) ?? [];

  return (
    <div className="fixed inset-0 z-50 bg-black/60 flex items-end sm:items-center justify-center p-0 sm:p-4 animate-fade-in select-none">
      <div className="bg-[#f7f8fb] w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl p-4 max-h-[92vh] overflow-y-auto shadow-2xl">
        <div className="flex items-center justify-between pb-2.5 border-b border-neutral-200">
          <div>
            <h3 className="text-sm font-bold text-neutral-900">Add a report</h3>
            <p className="text-[10px] text-neutral-500">Lab report, prescription or doctor note</p>
          </div>
          <button onClick={close} aria-label="Close" className="w-8 h-8 rounded-full bg-neutral-100 text-neutral-600 flex items-center justify-center cursor-pointer">✕</button>
        </div>

        {busy && (
          <div className="py-8 text-center space-y-1">
            <span className="material-symbols-outlined text-[36px] text-emerald-600 animate-pulse">cloud_upload</span>
            <p className="text-sm font-bold text-neutral-900">Uploading your report…</p>
            <p className="text-[11px] text-neutral-500">Saving securely to your Records Vault.</p>
          </div>
        )}

        {!busy && saved && (
          <div className="py-3 space-y-3">
            <div className="rounded-2xl bg-limeSoft border border-limeBright/40 p-3.5 space-y-1">
              <p className="text-xs font-bold text-emerald-950">
                {saved.processing
                  ? 'Saved · Reading in background'
                  : saved.doc?.isDuplicate || saved.row?.isDuplicate
                    ? 'Already in My Records'
                    : 'Saved to My Records'}
              </p>
              <p className="text-sm font-black text-neutral-900">{row?.title || saved.doc?.title || 'Your report'}</p>
              {saved.processing && (
                <p className="text-[11px] text-emerald-900 leading-snug">
                  FitSure is reading the details in the background. You can keep using the app — My Records updates automatically.
                </p>
              )}
              {saved.timedOut && !saved.processing && (
                <p className="text-[11px] text-amber-800 leading-snug">
                  Still processing in the background. Check My Records in a moment or tap &ldquo;Read this paper again&rdquo;.
                </p>
              )}
              {(saved.doc?.isDuplicate || saved.row?.isDuplicate) && !saved.processing && (
                <p className="text-[11px] text-emerald-900 leading-snug">
                  This prescription is already saved for today. FitSure kept your original copy without creating a duplicate.
                </p>
              )}
              {row?.date && <p className="text-[11px] font-semibold text-neutral-600">Dated {row.date}</p>}
              {!(saved.doc?.isDuplicate || saved.row?.isDuplicate) && !saved.processing && !isRx && saved.doc?.summary && <p className="text-[11px] text-neutral-700 leading-snug">{saved.doc.summary}</p>}
              {!(saved.doc?.isDuplicate || saved.row?.isDuplicate) && !saved.processing && !isRx && labs.length > 0 && <p className="text-[11px] text-neutral-700">{labs.length} results found</p>}
              {!(saved.doc?.isDuplicate || saved.row?.isDuplicate) && !saved.processing && !saved.timedOut && !isRx && (row?.errorCode === 'vision_key_missing' || saved.doc?.errorCode === 'vision_key_missing') && (
                <p className="text-[11px] text-amber-800 leading-snug">
                  Printed details were saved. Handwritten medicines could not be read automatically — tap Add medicine in Care below to enter them.
                </p>
              )}
              {!(saved.doc?.isDuplicate || saved.row?.isDuplicate) && !saved.processing && !saved.timedOut && !isRx && (row?.reading?.unclear?.length ?? 0) > 0 && !(row?.errorCode === 'vision_key_missing' || saved.doc?.errorCode === 'vision_key_missing') && (
                <p className="text-[11px] text-amber-800 leading-snug">{row.reading.unclear.join('; ')}</p>
              )}
              {!(saved.doc?.isDuplicate || saved.row?.isDuplicate) && !saved.processing && !saved.timedOut && !isRx && !labs.length && !saved.doc?.summary && !(row?.errorCode || saved.doc?.errorCode) && (
                <p className="text-[11px] text-neutral-700">We could not read medical details from this photo clearly. Try a brighter close-up photo.</p>
              )}
            </div>

            {isRx && <PrescriptionCard key={row.documentId} p={prescriptionFromReading(row)} onChanged={changed} onAddMedicine={onAddMedicine} />}

            {!isRx && !saved.processing && onAddMedicine && (row?.kind === 'prescription' || docType === 'prescription' || docType === '') && (
              <button type="button" onClick={onAddMedicine} className="w-full py-2.5 rounded-2xl bg-neutral-900 text-white font-bold text-xs cursor-pointer">
                Add medicine manually in Care
              </button>
            )}

            <button onClick={close} className="w-full py-3 rounded-2xl bg-[#97E432] text-neutral-950 font-black text-sm cursor-pointer">
              {saved.processing ? 'Done — Keep using FitSure' : 'Done'}
            </button>
            <button onClick={reset} className="w-full py-2.5 rounded-2xl bg-white border border-neutral-300 text-neutral-700 font-bold text-xs cursor-pointer">Add another report</button>
          </div>
        )}

        {!busy && !saved && (
          <div className="py-3 space-y-3">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wide text-neutral-500 mb-1.5">What is it?</p>
              <div className="flex flex-wrap gap-1.5">
                {TYPES.map((t) => (
                  <button
                    key={t.key || 'auto'}
                    type="button"
                    onClick={() => setDocType(t.key)}
                    className={`px-3 py-1.5 rounded-full text-[11px] font-bold cursor-pointer ${docType === t.key ? 'bg-neutral-900 text-white' : 'bg-white border border-neutral-200 text-neutral-700'}`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
            </div>

            {error && <p className="rounded-2xl bg-amber-50 border border-amber-200 p-3 text-xs font-bold text-amber-950 leading-snug">{error}</p>}

            <button onClick={() => choose('camera')} className="w-full py-3.5 rounded-2xl bg-[#97E432] text-neutral-950 font-black text-sm flex items-center justify-center space-x-2 active:scale-[0.98] transition cursor-pointer">
              <span className="material-symbols-outlined text-[22px]">photo_camera</span>
              <span>Take a photo</span>
            </button>
            <div className="grid grid-cols-2 gap-2">
              <button onClick={() => choose('gallery')} className="py-3 rounded-2xl bg-white border border-neutral-300 text-neutral-800 font-bold text-xs flex items-center justify-center space-x-1.5 cursor-pointer">
                <span className="material-symbols-outlined text-[18px]">photo_library</span>
                <span>From gallery</span>
              </button>
              <button onClick={() => choose('document')} className="py-3 rounded-2xl bg-white border border-neutral-300 text-neutral-800 font-bold text-xs flex items-center justify-center space-x-1.5 cursor-pointer">
                <span className="material-symbols-outlined text-[18px]">picture_as_pdf</span>
                <span>Choose a PDF</span>
              </button>
            </div>
            <p className="text-[10px] text-neutral-500 text-center">Keep the whole page in the photo, in good light.</p>
          </div>
        )}
      </div>
    </div>
  );
}
