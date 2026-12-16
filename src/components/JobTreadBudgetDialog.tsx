import { useEffect, useRef, useState } from 'react';
import { serializeJobTreadBudget, type BudgetReview, type buildJobTreadBudget } from '../utils/jobTreadBudget';
import { isResolvedJobTreadMapping, jobTreadCostTypes, readJobTreadMappings, saveJobTreadMapping, type JobTreadMapping } from '../utils/jobTreadMapping';
import './JobTreadBudgetDialog.css';

type Props = {
  budget: ReturnType<typeof buildJobTreadBudget>;
  proposalNumber: string;
  versionId: string;
  versionName: string;
  onClose: () => void;
};

const currency = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });

export default function JobTreadBudgetDialog({ budget, proposalNumber, versionId, versionName, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [reviews, setReviews] = useState<BudgetReview[]>(() => {
    const mappings = readJobTreadMappings(budget.mappingScope);
    return budget.rows.map(row => {
      const { costCode, costType } = mappings.get(row.mappingKey) || row;
      return { description: '', unit: row.unit, costCode, costType };
    });
  });
  const [notice, setNotice] = useState('');
  const unresolvedCount = reviews.filter(review => !isResolvedJobTreadMapping(review)).length;

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  const updateText = (index: number, key: 'unit' | 'description', value: string) => {
    setReviews(current => current.map((review, rowIndex) => rowIndex === index ? { ...review, [key]: value } : review));
    setNotice('');
  };

  const updateMapping = (index: number, update: Partial<JobTreadMapping>) => {
    const sourceId = budget.rows[index].sourceId;
    setReviews(current => current.map((review, rowIndex) =>
      budget.rows[rowIndex].sourceId === sourceId ? { ...review, ...update } : review));
    setNotice('');
  };

  const saveDefault = (index: number) => {
    const row = budget.rows[index];
    const { costCode, costType } = reviews[index];
    if (!isResolvedJobTreadMapping({ costCode, costType })) return;
    try {
      const mapping = { costCode: costCode.trim(), costType };
      saveJobTreadMapping(budget.mappingScope, row.mappingKey, mapping);
      setReviews(current => current.map((review, rowIndex) =>
        budget.rows[rowIndex].mappingKey === row.mappingKey ? { ...review, ...mapping } : review));
      setNotice('Default saved on this device and applied to matching items.');
    } catch {
      setNotice('Could not save the default. Your selection is still available for this export.');
    }
  };

  const download = () => {
    if (unresolvedCount) return;
    const csv = serializeJobTreadBudget(budget.rows, reviews);
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `${proposalNumber}-${versionId}-jobtread-budget.csv`.replace(/[^a-z0-9_.-]/gi, '-');
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
    setNotice('CSV download requested. Review the imported COGS total in JobTread before saving.');
  };

  return (
    <dialog ref={dialog} className="jobtread-budget-dialog" aria-labelledby="jobtread-budget-title"
      onCancel={event => { event.preventDefault(); onClose(); }}>
      <header className="jobtread-budget-header">
        <div>
          <h2 id="jobtread-budget-title">Review JobTread budget</h2>
          <p>{proposalNumber} · {versionName} · {budget.rows.length} cost items</p>
        </div>
        <button className="btn btn-secondary" type="button" onClick={onClose}>Close</button>
      </header>
      <p className="jobtread-budget-instructions">
        Internal use only. Resolve flagged codes and cost types before downloading.
        Save a default to reuse it for matching items on this device. Known units are filled in and can be edited. Lump sums have a blank unit.
        Selling prices are included where saved, and taxability is left blank.
        Use customer-safe descriptions. Importing this full revision into an existing job budget may duplicate items.
      </p>
      <datalist id="jobtread-cost-codes">
        {budget.costCodes.map(([code, name]) => <option key={code} value={code}>{name}</option>)}
      </datalist>
      <div className="jobtread-budget-table" tabIndex={0} aria-label="Budget items">
        <table>
          <thead>
            <tr>
              {['Cost group and item', 'Quantity', 'Unit cost', 'Unit', 'Cost code', 'Cost type', 'Description', 'Mapping'].map(heading =>
                <th key={heading} scope="col">{heading}</th>)}
            </tr>
          </thead>
          <tbody>
            {budget.rows.map((row, index) => {
              const review = reviews[index];
              const resolved = isResolvedJobTreadMapping(review);
              return (
                <tr key={row.name}>
                  <th scope="row"><small>{row.group}</small>{row.name}{!resolved && <small className="jobtread-budget-unresolved">Mapping needs review</small>}</th>
                  <td className="jobtread-budget-number">{row.quantity}</td>
                  <td className="jobtread-budget-number">{row.unitCost.toLocaleString('en-US', { maximumFractionDigits: 12, minimumFractionDigits: 2 })}</td>
                  <td><input aria-label={`Unit for ${row.name}`} value={review.unit} onChange={e => updateText(index, 'unit', e.target.value)} /></td>
                  <td><input aria-label={`Cost code for ${row.name}`} inputMode="numeric" list={budget.costCodes.length ? 'jobtread-cost-codes' : undefined}
                    value={review.costCode} onChange={e => updateMapping(index, { costCode: e.target.value })} /></td>
                  <td>
                    <select aria-label={`Cost type for ${row.name}`} value={review.costType}
                      onChange={e => updateMapping(index, { costType: e.target.value as BudgetReview['costType'] })}>
                      <option value="">Review</option>
                      {jobTreadCostTypes.map(type => <option key={type}>{type}</option>)}
                    </select>
                  </td>
                  <td><input aria-label={`Description for ${row.name}`} value={review.description} onChange={e => updateText(index, 'description', e.target.value)} /></td>
                  <td><button className="btn btn-secondary" type="button" disabled={!resolved} onClick={() => saveDefault(index)}
                    aria-label={`Save default for ${row.name}`}>Save default</button></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <footer className="jobtread-budget-footer">
        <dl><div><dt>Total COGS</dt><dd>{currency.format(budget.totalCostCents / 100)}</dd></div></dl>
        <div className="jobtread-budget-actions">
          <p role="status">{notice || `${unresolvedCount} rows need cost-code or cost-type review`}</p>
          <button className="btn btn-primary" type="button" disabled={unresolvedCount > 0} onClick={download}>Download JobTread CSV</button>
        </div>
      </footer>
    </dialog>
  );
}
