import React, { useCallback, useEffect, useState } from 'react';
import { api } from '../../services/api';
import {
  BigButton, Card, Empty, ErrorBox, Loading, Segmented, StatusBadge, useToast,
} from '../ui/senior';

const ICONS = {
  medication_reminder: 'medication',
  chrono_regimen: 'medication',
  health_alert: 'warning',
  vitals_anomaly: 'monitor_heart',
  safety_alert: 'health_and_safety',
  emergency_protocol: 'emergency',
  lab_result: 'science',
  document_ready: 'description',
  appointment: 'event',
  hydration_reminder: 'water_drop',
  nutrition_reminder: 'restaurant',
  circadian_goal: 'directions_walk',
  goal_achievement: 'emoji_events',
  inactivity: 'directions_walk',
  sleep_guard: 'bedtime',
  wellness_tip: 'lightbulb',
  medibot_ping: 'chat',
};

const sentenceCase = (text) => {
  const lower = String(text || '').toLowerCase();
  return lower.charAt(0).toUpperCase() + lower.slice(1);
};

/** "Today 9:30", "Yesterday 18:05" or "24 Nov 7:10", in the phone's time zone. */
function whenLabel(iso) {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return '';
  const time = at.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const today = new Date();
  const dayStart = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const diffDays = Math.round((dayStart(today) - dayStart(at)) / 86_400_000);
  if (diffDays === 0) return `Today ${time}`;
  if (diffDays === 1) return `Yesterday ${time}`;
  return `${at.toLocaleDateString([], { day: 'numeric', month: 'short' })} ${time}`;
}

function NotificationRow({ item, busy, onOpen, onAction, onDismiss }) {
  const unread = !item.readAt && item.status !== 'read' && item.status !== 'dismissed';
  const urgent = item.priority === 'critical' || item.priority === 'high';
  return (
    <Card className={unread ? '!border-slate-900' : ''}>
      <div className="flex items-start gap-3">
        <span className={`material-symbols-outlined text-[32px] ${urgent ? 'text-red-700' : 'text-[#4d7c0f]'}`} aria-hidden="true">
          {ICONS[item.category] ?? 'notifications'}
        </span>
        <div className="min-w-0 flex-1">
          <div className="mb-1 flex flex-wrap items-center gap-2">
            {unread && <StatusBadge level={urgent ? 'urgent' : 'info'}>New</StatusBadge>}
            <span className="text-base text-slate-600">{whenLabel(item.createdAt)}</span>
          </div>
          <p className="text-xl font-bold leading-snug">{item.title}</p>
          <p className="mt-1 text-lg text-slate-800">{item.body}</p>
        </div>
      </div>
      <div className="mt-4 space-y-2">
        {item.actionLabel && (
          <BigButton variant="primary" disabled={busy} onClick={() => onAction(item)}>{sentenceCase(item.actionLabel)}</BigButton>
        )}
        <div className="grid grid-cols-2 gap-2">
          {unread && <BigButton variant="secondary" disabled={busy} onClick={() => onOpen(item)}>Mark as read</BigButton>}
          <BigButton variant="secondary" disabled={busy} className={unread ? '' : 'col-span-2'} onClick={() => onDismiss(item)}>Remove</BigButton>
        </div>
      </div>
    </Card>
  );
}

export function NotificationCenterModal({ isOpen, onClose }) {
  const [items, setItems] = useState(null);
  const [error, setError] = useState('');
  const [view, setView] = useState('new');
  const [busyId, setBusyId] = useState(null);
  const [say, toast] = useToast();

  const load = useCallback(async () => {
    try {
      const res = await api.getNotifications({ limit: 50 });
      setItems(res.notifications ?? []);
      setError('');
    } catch (err) {
      setError(err.message || 'Could not load your messages.');
    }
  }, []);

  useEffect(() => {
    if (isOpen) { setItems(null); load(); }
  }, [isOpen, load]);

  if (!isOpen) return null;

  const withBusy = async (id, work) => {
    setBusyId(id);
    try {
      await work();
    } catch (err) {
      say(err.message || 'That did not work. Please try again.');
    } finally {
      setBusyId(null);
    }
  };

  const markRead = (item) => withBusy(item.id, async () => {
    await api.recordNotificationEngagement(item.id, 'read');
    await load();
  });

  const dismiss = (item) => withBusy(item.id, async () => {
    await api.recordNotificationEngagement(item.id, 'dismissed');
    await load();
  });

  const act = (item) => withBusy(item.id, async () => {
    const res = await api.executeNotificationAction(item.id, item.actionLabel);
    await api.recordNotificationEngagement(item.id, 'tapped').catch(() => {});
    say(res.feedbackToast || res.message || 'Done');
    await load();
  });

  const visible = (items ?? []).filter((n) => n.status !== 'dismissed');
  const unread = visible.filter((n) => !n.readAt && n.status !== 'read');
  const shown = view === 'new' ? unread : visible;

  const markAllRead = async () => {
    setBusyId('all');
    try {
      await Promise.all(unread.map((n) => api.recordNotificationEngagement(n.id, 'read')));
      await load();
    } catch (err) {
      say(err.message || 'Could not mark them all as read.');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="fixed inset-0 z-[55] flex justify-center bg-black/60" role="dialog" aria-modal="true" aria-label="Messages">
      <div className="h-full w-full max-w-[430px] overflow-y-auto bg-slate-50 px-5 pb-10 pt-5">
        <div className="mb-4 flex items-center justify-between gap-3">
          <h1 className="text-[28px] font-extrabold">Messages</h1>
          <button type="button" onClick={onClose} className="min-h-[52px] rounded-xl border-2 border-slate-400 bg-white px-5 text-lg font-bold">Close</button>
        </div>

        <Segmented
          value={view}
          onChange={setView}
          options={[{ value: 'new', label: `New (${unread.length})` }, { value: 'all', label: 'All' }]}
        />

        <div className="mt-5 space-y-4">
          <ErrorBox message={error} onRetry={load} />
          {items === null && !error && <Loading text="Loading your messages…" />}
          {items !== null && shown.length === 0 && (
            <Empty
              icon="mark_email_read"
              title={view === 'new' ? 'You are all caught up' : 'No messages yet'}
              text={view === 'new' ? 'There is nothing new to read.' : 'Reminders and health alerts will appear here.'}
            />
          )}
          {view === 'new' && unread.length > 1 && (
            <BigButton variant="secondary" disabled={busyId === 'all'} onClick={markAllRead}>Mark all as read</BigButton>
          )}
          {shown.map((item) => (
            <NotificationRow
              key={item.id}
              item={item}
              busy={busyId === item.id || busyId === 'all'}
              onOpen={markRead}
              onAction={act}
              onDismiss={dismiss}
            />
          ))}
        </div>
      </div>
      {toast}
    </div>
  );
}
