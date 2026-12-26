import { useState } from 'react';
import { EvolutionOverview } from './EvolutionOverview';
import { SampleIntakePanel } from './SampleIntakePanel';
import { AttributionList } from './AttributionList';
import { ProposalList } from './ProposalList';
import { ProposalDetail } from './ProposalDetail';
import { EvolutionV2Panel } from './EvolutionV2Panel';

export interface EvolutionWorkspaceProps {
  openProposalId: string;
  refreshKey: number;
  onOpenProposal: (id: string) => void;
  onCloseProposal: () => void;
}

export function EvolutionWorkspace({ openProposalId, refreshKey, onOpenProposal, onCloseProposal }: EvolutionWorkspaceProps) {
  const [localTick, setLocalTick] = useState(0);
  const bump = () => setLocalTick((value) => value + 1);
  const tick = refreshKey + localTick;

  if (openProposalId) {
    return (
      <ProposalDetail
        proposalId={openProposalId}
        refreshKey={tick}
        onBack={onCloseProposal}
        onChanged={bump}
      />
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <EvolutionOverview refreshKey={tick} onOpenProposal={onOpenProposal} />
      <EvolutionV2Panel refreshKey={tick} />
      <div className="sx-quality-grid-1-1">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <SampleIntakePanel onCollected={() => bump()} />
          <AttributionList refreshKey={tick} onChanged={bump} />
        </div>
        <ProposalList refreshKey={tick} onOpenProposal={onOpenProposal} onChanged={bump} />
      </div>
    </div>
  );
}