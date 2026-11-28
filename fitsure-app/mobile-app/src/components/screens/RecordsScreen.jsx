import React, { useState } from 'react';
import { api } from '../../services/api';
import {
  BigButton, Card, Empty, ErrorBox, Loading, Page, SectionTitle, Segmented, StatusBadge, Title, useLoad,
} from '../ui/senior';

const dayLabel = (iso) => {
  if (!iso) return '';
  return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${String(iso).slice(0, 10)}T12:00:00Z`));
};

const LEVEL_FOR = { in_range: 'good', above_target: 'watch', below_target: 'low' };
const KIND_ICON = { lab_report: 'lab_profile', medication: 'medication', condition: 'health_and_safety', prescription: 'receipt_long', document: 'description' };

function ResultRow({ r }) {
  const [open, setOpen] = useState(false);
  const level = LEVEL_FOR[r.status] ?? 'info';
  return (
    <li className="py-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xl font-bold">{r.plainName || r.name}</p>
          {r.plainName && <p className="text-base text-slate-700">Test name: {r.shortName || r.name}</p>}
        </div>
        <p className="shrink-0 text-right text-2xl font-extrabold">{r.valueLabel} <span className="text-lg font-bold text-slate-700">{r.unit}</span></p>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <StatusBadge level={level}>{r.plainStatus?.label || r.statusLabel}</StatusBadge>
        {r.target?.label && <span className="text-lg text-slate-700">{r.target.label}</span>}
      </div>
      {r.previous?.label && <p className="mt-1 text-lg text-slate-700">Last time, {r.previous.label}</p>}
      {r.about && (
        <>
          <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open} className="mt-2 min-h-[44px] text-lg font-bold text-[#365314] underline">
            {open ? 'Hide explanation' : 'What does this mean?'}
          </button>
          {open && <p className="text-lg text-slate-800">{r.about}</p>}
        </>
      )}
    </li>
  );
}

function ResultsView({ report }) {
  if (!report) {
    return <Empty icon="lab_profile" title="No test results yet" text="When a blood test report is added to your records, the results will be explained here in plain words." />;
  }
  return (
    <div className="space-y-4">
      <Card className="border-[#65a30d] bg-[#f7fee7]">
        <p className="text-xl text-slate-700">{report.title} · {report.collectedLabel}</p>
        <p className="mt-1 text-2xl font-extrabold">{report.summary.headline}</p>
        {report.orderedBy?.name && <p className="text-lg text-slate-800">Asked for by {report.orderedBy.name}</p>}
        {report.summary.note && <p className="mt-2 text-lg text-slate-800">{report.summary.note}</p>}
      </Card>
      <Card>
        <ul className="divide-y-2 divide-slate-100">{report.results.map((r) => <ResultRow key={r.id} r={r} />)}</ul>
      </Card>
      {report.disclaimer && <p className="text-base text-slate-700">{report.disclaimer}</p>}
    </div>
  );
}

function MyHealthView({ overview }) {
  const meds = useLoad(() => api.getRecordMedications());
  const conditions = overview.conditions.items;
  return (
    <div className="space-y-5">
      <section className="space-y-3">
        <SectionTitle>My health conditions</SectionTitle>
        {conditions.length === 0 ? <Empty icon="health_and_safety" title="None added" text="Your doctor's diagnoses will be listed here." /> : conditions.map((c) => (
          <Card key={c.id}>
            <p className="text-2xl font-bold">{c.name}</p>
            <p className="text-lg text-slate-700">{c.subtitle}</p>
          </Card>
        ))}
      </section>
      <section className="space-y-3">
        <SectionTitle>Medicines I take</SectionTitle>
        {meds.loading && !meds.data ? <Loading /> : meds.error && !meds.data ? <ErrorBox message={meds.error} onRetry={meds.reload} /> : (
          meds.data.items.length === 0 ? <Empty icon="medication" title="No medicines yet" /> : meds.data.items.map((m) => (
            <Card key={m.id}>
              <p className="text-2xl font-bold">{m.label}</p>
              <p className="text-lg text-slate-700">{m.schedule.map((s) => s.time).join(', ')}{m.purpose ? ` · For ${m.purpose}` : ''}</p>
            </Card>
          ))
        )}
      </section>
    </div>
  );
}

function TimelineView() {
  const [items, setItems] = useState([]);
  const [cursor, setCursor] = useState(null);
  const [hasMore, setHasMore] = useState(false);
  const [more, setMore] = useState(false);
  const first = useLoad(async () => {
    const page = await api.getRecordsTimeline();
    setItems(page.items); setCursor(page.nextCursor); setHasMore(page.hasMore);
    return page;
  });

  const loadMore = async () => {
    setMore(true);
    try {
      const page = await api.getRecordsTimeline(cursor);
      setItems((prev) => [...prev, ...page.items]); setCursor(page.nextCursor); setHasMore(page.hasMore);
    } catch { /* the Try again button below reloads from the start */ } finally { setMore(false); }
  };

  if (first.loading && items.length === 0) return <Loading />;
  if (first.error && items.length === 0) return <ErrorBox message={first.error} onRetry={first.reload} />;
  if (items.length === 0) return <Empty icon="history" title="Nothing in your history yet" text="Test reports, prescriptions and diagnoses will be listed here, newest first." />;
  return (
    <div className="space-y-3">
      {items.map((it) => (
        <Card key={it.id}>
          <div className="flex items-center gap-4">
            <span className="material-symbols-outlined text-[36px] text-[#365314]" aria-hidden="true">{KIND_ICON[it.kind] ?? 'description'}</span>
            <div>
              <p className="text-xl font-bold">{it.title}</p>
              <p className="text-lg text-slate-700">{it.typeLabel} · {dayLabel(it.date)}</p>
            </div>
          </div>
        </Card>
      ))}
      {hasMore && <BigButton variant="secondary" disabled={more} onClick={loadMore}>{more ? 'Loading…' : 'Show older'}</BigButton>}
    </div>
  );
}

export function RecordsScreen() {
  const [view, setView] = useState('results');
  const { data, error, loading, reload } = useLoad(() => api.getRecordsOverview());
  return (
    <Page>
      <Title sub="Your test results, conditions and medical history in one place.">My records</Title>
      <Segmented value={view} onChange={setView} options={[{ value: 'results', label: 'Results' }, { value: 'health', label: 'My health' }, { value: 'history', label: 'History' }]} />
      {view === 'history' ? <TimelineView /> : loading && !data ? <Loading /> : error && !data ? <ErrorBox message={error} onRetry={reload} /> : (
        view === 'results' ? <ResultsView report={data.latestReport} /> : <MyHealthView overview={data} />
      )}
    </Page>
  );
}
