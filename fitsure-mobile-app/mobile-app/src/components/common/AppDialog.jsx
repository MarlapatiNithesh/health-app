import React, { createContext, useCallback, useContext, useRef, useState } from 'react';

// One friendly sheet for every question and notice in the app, instead of the browser's own pop-up
// ("The page at http://... says"). confirm() answers true or false; notify() shows a message with one button.
const DialogContext = createContext(null);

export function DialogProvider({ children }) {
  const [dialog, setDialog] = useState(null);
  const resolver = useRef(null);

  const close = useCallback((answer) => {
    setDialog(null);
    resolver.current?.(answer);
    resolver.current = null;
  }, []);

  const confirm = useCallback((options) => new Promise((resolve) => {
    resolver.current = resolve;
    setDialog({ kind: 'confirm', ...options });
  }), []);

  const notify = useCallback((options) => new Promise((resolve) => {
    resolver.current = resolve;
    setDialog({ kind: 'notify', ...(typeof options === 'string' ? { message: options } : options) });
  }), []);

  return (
    <DialogContext.Provider value={{ confirm, notify }}>
      {children}
      {dialog && (
        <div className="fixed inset-0 z-[100] bg-black/55 flex items-end sm:items-center justify-center p-0 sm:p-4 animate-fade-in" onClick={() => close(false)}>
          <div className="bg-white w-full sm:max-w-sm rounded-t-3xl sm:rounded-3xl p-4 shadow-2xl space-y-3" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
            {dialog.title && <h3 className="text-sm font-bold text-neutral-900">{dialog.title}</h3>}
            <p className="text-xs text-neutral-700 leading-snug whitespace-pre-line">{dialog.message}</p>
            {dialog.kind === 'confirm' ? (
              <div className="grid grid-cols-2 gap-2">
                <button type="button" onClick={() => close(false)} className="py-2.5 rounded-xl bg-white border border-neutral-300 text-neutral-700 font-bold text-xs cursor-pointer">{dialog.cancelLabel || 'Cancel'}</button>
                <button type="button" onClick={() => close(true)} className={`py-2.5 rounded-xl font-black text-xs cursor-pointer ${dialog.danger ? 'bg-red-600 text-white' : 'bg-[#97E432] text-neutral-950'}`}>{dialog.confirmLabel || 'OK'}</button>
              </div>
            ) : (
              <button type="button" onClick={() => close(true)} className="w-full py-2.5 rounded-xl bg-[#97E432] text-neutral-950 font-black text-xs cursor-pointer">{dialog.okLabel || 'OK'}</button>
            )}
          </div>
        </div>
      )}
    </DialogContext.Provider>
  );
}

// Outside the provider (tests, odd mounts) it falls back to the browser so nothing breaks.
export function useDialog() {
  const ctx = useContext(DialogContext);
  return ctx ?? {
    confirm: async ({ message }) => window.confirm(message),
    notify: async (o) => window.alert(typeof o === 'string' ? o : o.message),
  };
}
