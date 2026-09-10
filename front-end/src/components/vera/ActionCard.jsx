// A fix VERA proposes, and the only way one gets applied.
//
// The assistant's text is never wired to an action. VERA analyses, ranks the
// candidates and says which are safe; this card is where a person decides. That
// separation is deliberate — a model that can quietly rewrite which employee
// owns 200 transactions is a different and much worse product than one that
// shows you the evidence and waits.
//
// The card therefore always shows: how many transactions the click will touch,
// every raw IIS spelling that will be updated, the runner-up candidates, and
// VERA's own caveat when the top two scores are too close to call.

import { CheckCircleFilled, ExclamationCircleFilled, WarningFilled } from '@ant-design/icons';
import { Button, Radio } from 'antd';
import { useState } from 'react';
import { getApiMessage, veraApi } from '../../services/api.js';

const VERDICTS = {
  confident: { label: 'Strong match', tone: 'ok', Icon: CheckCircleFilled },
  probable: { label: 'Probable', tone: 'warn', Icon: ExclamationCircleFilled },
  ambiguous: { label: 'Too close to call', tone: 'risk', Icon: WarningFilled },
  weak: { label: 'Weak match', tone: 'risk', Icon: WarningFilled },
  no_candidate: { label: 'No candidate', tone: 'risk', Icon: WarningFilled },
};

export default function ActionCard({ action, onApplied }) {
  const [choice, setChoice] = useState(action.candidates?.[0]?.employeeId || null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(null);
  const [error, setError] = useState('');

  const verdict = VERDICTS[action.verdict] || VERDICTS.probable;
  const { Icon } = verdict;
  // A proposal VERA itself is unsure about should not be one click away from
  // applied — make the reviewer pick deliberately.
  const risky = verdict.tone === 'risk';
  const selected = action.candidates?.find((candidate) => candidate.employeeId === choice) || null;

  const apply = async () => {
    if (!selected || busy) return;
    setBusy(true);
    setError('');
    try {
      const { data } = await veraApi.applyReceiverMatch({
        receiverNames: action.receiverNames?.length ? action.receiverNames : [action.receiverName],
        employeeId: selected.employeeId,
        sourceVerdict: action.verdict,
      });
      setDone(data);
      onApplied?.(data);
    } catch (requestError) {
      setError(getApiMessage(requestError, 'The link could not be applied.'));
    } finally {
      setBusy(false);
    }
  };

  if (done) {
    return (
      <div className="vera-action is-done">
        <CheckCircleFilled />
        <span>{done.message}</span>
      </div>
    );
  }

  return (
    <div className={`vera-action tone-${verdict.tone}`}>
      <header>
        <div className="vera-action-title">
          <strong>{action.receiverName}</strong>
          <span>
            {action.transactionCount} transaction{action.transactionCount === 1 ? '' : 's'}
            {action.state === 'needs_review' ? ' · currently needs review' : ' · unmatched'}
          </span>
        </div>
        <span className={`vera-verdict tone-${verdict.tone}`}><Icon /> {verdict.label}</span>
      </header>

      <p className="vera-action-advice">{action.advice}</p>

      <Radio.Group
        className="vera-candidates"
        value={choice}
        onChange={(event) => setChoice(event.target.value)}
        disabled={busy}
      >
        {(action.candidates || []).map((candidate) => (
          <Radio key={candidate.employeeId} value={candidate.employeeId}>
            <span className="vera-cand-name">{candidate.name}</span>
            <span className="vera-cand-meta">
              {[candidate.embId, candidate.section, candidate.status].filter(Boolean).join(' · ') || 'no roster detail'}
            </span>
            <span className="vera-cand-score">{Math.round(candidate.confidence * 100)}% · {candidate.strategy}</span>
          </Radio>
        ))}
      </Radio.Group>

      {action.receiverNames?.length > 1 && (
        <p className="vera-action-scope">
          Updates every transaction under {action.receiverNames.length} IIS spellings: {action.receiverNames.join(' · ')}
        </p>
      )}

      {error && <p className="vera-action-error">{error}</p>}

      <footer>
        <Button
          type="primary"
          size="small"
          danger={risky}
          loading={busy}
          disabled={!selected}
          onClick={apply}
        >
          {risky ? 'Apply anyway' : 'Apply link'}
        </Button>
        <span className="vera-action-note">
          {selected
            ? `Links ${action.transactionCount} transaction${action.transactionCount === 1 ? '' : 's'} to ${selected.name}.`
            : 'Choose an employee first.'}
        </span>
      </footer>
    </div>
  );
}
