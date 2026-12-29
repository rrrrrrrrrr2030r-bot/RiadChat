import React from 'react';

/** Shared legendary primitives for the restructured Marah hierarchy. */

export const MarahSectionHeader: React.FC<{
  title: string;
  subtitle?: string;
  action?: React.ReactNode;
}> = ({ title, subtitle, action }) => (
  <div className="marah-section-header">
    <div className="min-w-0">
      <h2 className="marah-section-title">{title}</h2>
      {subtitle ? <p className="marah-section-subtitle">{subtitle}</p> : null}
    </div>
    {action}
  </div>
);

export const MarahCard: React.FC<{
  children: React.ReactNode;
  className?: string;
}> = ({ children, className = '' }) => (
  <div className={`marah-card ${className}`}>{children}</div>
);

export const MarahGoldButton: React.FC<{
  children: React.ReactNode;
  onClick?: () => void;
  ariaLabel?: string;
}> = ({ children, onClick, ariaLabel }) => (
  <button type="button" onClick={onClick} aria-label={ariaLabel} className="marah-btn-gold">
    {children}
  </button>
);
