import React, { useState } from 'react';
import { LabLeaseGuard } from '@c2pig/lab-shell';
import { LabBriefModal } from './components/resilience/LabBriefModal';
import { ResilienceTabletopPage } from './pages/ResilienceTabletopPage';

export default function App(): React.ReactElement {
  const [showLabBrief, setShowLabBrief] = useState(false);
  const [leaseSessionEpoch, setLeaseSessionEpoch] = useState(0);

  return (
    <>
      <LabLeaseGuard
        labSlug="resilience-tabletop"
        labTitle="Chaos & Cyber Resilience Tabletop Simulator"
        onLeaseEnded={() => setLeaseSessionEpoch((prev) => prev + 1)}
        onOpenLabFlow={() => setShowLabBrief(true)}
      >
        <ResilienceTabletopPage
          key={leaseSessionEpoch}
          onBack={() => {
            window.location.href =
              window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1'
                ? 'http://localhost:5173/'
                : 'https://0trust.dev/';
          }}
          onOpenLabFlow={() => setShowLabBrief(true)}
        />
      </LabLeaseGuard>

      <LabBriefModal open={showLabBrief} onClose={() => setShowLabBrief(false)} />
    </>
  );
}
