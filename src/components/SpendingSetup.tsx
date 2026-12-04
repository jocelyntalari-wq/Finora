import React, { useEffect, useState } from 'react';
import { apiRequest } from '../lib/api';
import { formatINR } from '../../shared/finance';
const fields = [
 ['balance','Current total bank + cash + accessible savings balance','Include protected money only if you subtract it below. Do not include expected income, credit limits or duplicate accounts.'],
 ['bills','Unpaid bills','Include overdue bills and those due this month.'],
 ['essentials','Remaining essential personal and business expenses','Include only expenses still to pay this month, not amounts already entered as bills or EMIs.'],
 ['emi','Remaining loan payments','Exclude EMIs already included under unpaid bills.'],
 ['protectedFunds','Existing protected savings / emergency money','Only the portion already included in your current balance that must not be spent.'],
 ['emergency','Additional emergency fund contribution','Remaining contribution this month, not existing protected savings.'],
 ['goals','Additional goal and other savings contributions','Remaining planned contributions, excluding the emergency amount above.'],
] as const;
type Inputs = Record<typeof fields[number][0],string>;
type Setup = {status:'estimated'|'review_required'|'setup_required';confirmedLimit:string|null;shortfall:string|null;totalReserved:string|null;inputs:Inputs|null;suggested:Inputs;version:string;monthEnd:string;notes:string[]};
export function SpendingSetup({onSaved}:{onSaved:()=>void}) {
 const [data,setData]=useState<Setup|null>(null);
 const [values,setValues]=useState<Inputs|null>(null);
 const [confirmed,setConfirmed]=useState(false);
 const [editing,setEditing]=useState(false);
 const [busy,setBusy]=useState(false);
 const [error,setError]=useState('');
 async function load() {
   setBusy(true);setError('');setConfirmed(false);
   try {const result=await apiRequest<Setup>('/analytics/safe-to-spend');setData(result);setValues(result.inputs ?? result.suggested);setEditing(result.status!=='estimated');}
   catch(e){setError(e instanceof Error?e.message:'Unable to load spending setup.');}
   finally{setBusy(false);}
 }
 useEffect(()=>{void load();},[]);
 async function save(e:React.FormEvent) {
   e.preventDefault();if(!data||!values||!confirmed||busy)return;
   setBusy(true);setError('');
   try {const result=await apiRequest<Setup>('/analytics/safe-to-spend/setup',{method:'PUT',body:JSON.stringify({inputs:values,confirmed,version:data.version})});setData(result);setValues(result.inputs);setEditing(false);setConfirmed(false);onSaved();}
   catch(e){setError(e instanceof Error?e.message:'Could not save.');}
   finally{setBusy(false);}
 }
 return <section className="finora-card p-5 mb-5 space-y-3">
   <div className="flex flex-wrap items-center justify-between gap-2"><div><h2 className="text-lg font-bold text-[#6D28D9]">Safe-to-Spend setup</h2><p className="text-xs text-slate-500">Review your balances and remaining commitments through {data?.monthEnd || 'this month'}.</p></div><button type="button" disabled={busy} onClick={()=>void load()} className="px-3 py-2 border rounded-xl text-xs">Refresh</button></div>
   {error&&<p role="alert" className="text-red-600 text-sm">{error}</p>}
   {data&&<div className="rounded-xl border border-slate-200 p-3"><p className="text-xs text-slate-500">User-reviewed spending estimate</p><p className="text-2xl font-bold text-[#0D9488]">{data.confirmedLimit===null?'Not available':formatINR(data.confirmedLimit)}</p>{data.shortfall!==null&&Number(data.shortfall)>0&&<p className="text-sm text-red-600">Shortfall: {formatINR(data.shortfall)}</p>}{data.confirmedLimit===null&&<p className="text-xs text-slate-500">Review required. Any zero shown in the older dashboard card is not a confirmed limit.</p>}</div>}
   {data&&!editing&&<button type="button" onClick={()=>{setEditing(true);setConfirmed(false);}} className="text-sm font-semibold text-[#6D28D9]">Edit and reconfirm</button>}
   {editing&&data&&values&&<form onSubmit={save} className="space-y-3"><p className="text-xs text-slate-500">Recorded amounts are suggestions only. Correct them and enter zero where nothing is due. Do not count the same commitment twice.</p><div className="grid gap-3 sm:grid-cols-2">{fields.map(([key,label,hint])=><label key={key} className="block space-y-1 text-sm"><span className="font-semibold">{label} (₹)</span><input required type="number" min="0" max="999999999999.99" step="0.01" value={values[key]} onChange={e=>{setValues({...values,[key]:e.target.value});setConfirmed(false);}} className="w-full border rounded-lg p-2 text-slate-900 bg-white"/><span className="block text-xs text-slate-500">{hint}</span></label>)}</div><label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/><span>I reviewed current balances and all remaining obligations; amounts are complete to the best of my knowledge and not double-counted.</span></label><button disabled={!confirmed||busy} className="rounded-xl bg-[#6D28D9] text-white px-4 py-2 font-semibold text-sm disabled:opacity-50">{busy?'Saving…':'Confirm & calculate'}</button></form>}
   <p className="text-xs text-slate-500">Not linked to live bank data. Review again each day and whenever your financial records or balances change. An estimate, not a guarantee.</p>
 </section>;
}
