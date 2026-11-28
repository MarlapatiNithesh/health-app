import React from 'react';
import { useAuth } from '../../context/AuthContext';
import { BigButton, Sheet } from '../ui/senior';

export function LogoutModal({ isOpen, onClose }) {
  const { logout } = useAuth();

  const confirm = () => {
    onClose();
    logout();
  };

  return (
    <Sheet open={isOpen} title="Sign out?" onClose={onClose}>
      <p className="mb-5 text-xl text-slate-800">
        You will need your email and password to sign in again. Your health information stays safe in your account.
      </p>
      <div className="space-y-3">
        <BigButton variant="danger" icon="logout" onClick={confirm}>Yes, sign me out</BigButton>
        <BigButton variant="secondary" onClick={onClose}>No, stay signed in</BigButton>
      </div>
    </Sheet>
  );
}
