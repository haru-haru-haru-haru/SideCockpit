import React from 'react';

interface EmptyStateProps {
  icon: React.ReactNode;
  text: string;
  action?: React.ReactNode;
  compact?: boolean;
}

export const EmptyState: React.FC<EmptyStateProps> = ({ icon, text, action, compact = false }) => {
  return (
    <div className="sleek-empty" style={compact ? { minHeight: 58, padding: 8, gap: 5 } : undefined}>
      <span className="sleek-empty-icon">{icon}</span>
      <span className="sleek-empty-text" style={compact ? { fontSize: 11 } : undefined}>
        {text}
      </span>
      {action}
    </div>
  );
};
