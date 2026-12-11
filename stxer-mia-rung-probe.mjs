import fs from 'node:fs';
import { Cl, cvToString, deserializeCV } from '@stacks/transactions';
import { SimulationBuilder, getSimulationResult, submitSimulationSteps, callContract } from 'stxer';

const NODE = process.env.STACKS_API_URL || 'https://api.hiro.so';
const OUT = process.env.SIM_RESULTS_DIR || 'simulations/results/mia-rung-probe';
const DAO = 'SP8A9HZ3PKST0S42VM9523Z9NV42SZ026V4K39WH';
const BASE = `${DAO}.base-dao`, DIRECT = `${DAO}.ccd001-direct-execute`;
const MIA = 'SP1H1733V5MZ3SZ9XRW9FKYGEZT0JDGEB8Y634C7R.miamicoin-token-v2';
const APPROVERS = ['SP7DGES13508FHRWS1FB0J3SZA326FP6QRMB6JDE', 'SP3YYGCGX1B62CYAH4QX7PQE63YXG7RDTXD8BQHJQ',
  'SPN4Y5QPGQA8882ZXW90ADC2DHYXMSTN8VAR8C3X', 'SP2R0DQYR7XHD161SH2GK49QRP1YSV7HE9JSG7W6G', 'SP372JVX6EWE2M0XPA84MWZYRRG2M6CAC4VVC12V1'];
const A = 'SP3HXJJMJQ06GNAZ8XWDN1QM48JEDC6PP6W3YZPZJ', B = 'SP22WH53NS94VR6N145ZX77BK4S0EWFBE41VW3Z6B', C = 'SP1FJ0MY8M18KZF43E85WJN48SDXYS1EC4BCQW02S';
const FUNDER = process.env.STX_FUNDER || 'SP2XXSW2KPPTY7KJDYS9RQ868D7JH58QSZKK8KXAV';
const D = 'SP102V8P0F7JX67ARQ77WEA3D3CFB5XW39REDT0AM';
const BOOK = `${D}.ccd015-redemption-book-mia-stx`, VAULT = `${D}.ccd016-swap-vault-mia-v2`;
const PROPOSAL = `${D}.ccip028-activate-mia-fair-redemption`;
const BPS = [250, 500, 750, 1000, 1500, 2000, 2500, 3000, 3500, 3750];
const R = Object.fromEntries(BPS.map(b => [b, `${D}.mia-rung-${b}-v1`]));
const DISPATCH = `${D}.mia-rung-dispatch`, SEND = `${D}.sim-stx-send`;
const M = 1000000n, PS = 100000000n;

fs.mkdirSync(OUT, { recursive: true });
const report = { status: 'running', checks: [] };
let sid;
function save() { fs.writeFileSync(`${OUT}/result.json`, JSON.stringify(report, null, 2) + '\n'); }
function check(label, actual, expected) {
  const pass = typeof expected === 'function' ? expected(actual) : String(actual) === String(expected);
  report.checks.push({ label, actual: String(actual), pass }); save();
  console.log(`${pass ? 'PASS' : 'FAIL'} ${label}: ${actual}`);
  return actual;
}
function ok(v) { return v.startsWith('(ok'); }
function uint(v) { const m = String(v).match(/u(\d+)/); if (!m) throw new Error(`not uint: ${v}`); return BigInt(m[1]); }
function field(v, k) { const m = String(v).match(new RegExp(`\\(${k} u(\\d+)`)); return m ? BigInt(m[1]) : null; }
function p(c) { return Cl.principal(c); }
function rungs(list) { return Cl.list(list.map(p)); }
function alloc(pairs) { return Cl.list(pairs.map(([r, amt]) => Cl.tuple({ rung: p(r), amount: Cl.uint(amt) }))); }
function src(path) { return fs.readFileSync(path, 'utf8'); }
async function read(contract, code) {
  const r = await submitSimulationSteps(sid, { steps: [{ Eval: [D, '', contract, code] }] });
  const s = r.steps[0].Result ?? r.steps[0];
  if (s?.Eval && 'Ok' in s.Eval) return cvToString(deserializeCV(s.Eval.Ok));
  throw new Error(JSON.stringify(s));
}
async function call(label, sender, contract, fn, args = [], expected = ok) {
  const r = await callContract(sid, { sender, contract, functionName: fn, functionArgs: args, fee: 0 });
  const res = r.vmError || (r.pcAborted ? 'pc-aborted' : r.result);
  return check(label, res, expected);
}
async function advance(n) {
  const r = await submitSimulationSteps(sid, { steps: [{ AdvanceBlocks: { bitcoin_blocks: n, stacks_blocks_per_bitcoin: 1 } }] });
  const s = r.steps[0].Result ?? r.steps[0];
  if (!s?.AdvanceBlocks?.Ok) throw new Error(JSON.stringify(s).slice(0, 500));
}
async function mia(who) { return uint(await read(MIA, `(get-balance '${who})`)); }
async function stx(who) { return uint(await read(BOOK, `(stx-get-balance '${who})`)); }
async function offer(who) { return read(BOOK, `(get-offer '${who})`); }
async function state(rung) { return read(rung, '(get-state)'); }
function ask(amount, par, bps) { return (amount * par / PS) * (10000n - BigInt(bps)) / 10000n; }

async function main() {
  const tip = (await (await fetch(`${NODE}/extended/v1/block?limit=1`)).json()).results[0];
  const rung = src('contracts/rungs/mia-rung.clar');
  let b = SimulationBuilder.new({ stacksNodeAPI: NODE }).useBlockHeight(tip.height).withSender(D);
  b = b.addContractDeploy({ contract_name: 'ccd015-redemption-book-mia-stx', source_code: src('contracts/extensions/ccd015-redemption-book-mia-stx.clar') });
  b = b.addContractDeploy({ contract_name: 'ccd016-swap-vault-mia-v2', source_code: src('contracts/extensions/ccd016-swap-vault-mia-v2.clar') });
  for (const bps of BPS) b = b.addContractDeploy({ contract_name: `mia-rung-${bps}-v1`, source_code: rung });
  b = b.addContractDeploy({ contract_name: 'mia-rung-dispatch', source_code: src('contracts/rungs/mia-rung-dispatch.clar') });
  b = b.addContractDeploy({ contract_name: 'ccip028-activate-mia-fair-redemption', source_code: src('contracts/proposals/ccip028-activate-mia-fair-redemption.clar') });
  b = b.addContractDeploy({ contract_name: 'sim-stx-send', source_code: '(define-public (send (amount uint) (to principal)) (stx-transfer? amount tx-sender to))\n' });
  sid = await b.run();
  report.url = `https://stxer.xyz/simulations/mainnet/${sid}`; report.parentHeight = tip.height; console.log(report.url); save();
  const res = await getSimulationResult(sid);
  for (const [i, s] of res.steps.entries()) {
    const t = s.Result?.Transaction?.Ok;
    check(`deploy #${i}`, t && !t.vm_error ? cvToString(deserializeCV(t.result)) : JSON.stringify(s.Result).slice(0, 400), v => v === 'true' || v === '(ok true)');
  }
  for (const bps of BPS) await call(`init ${bps}`, C, R[bps], 'initialize', [Cl.uint(bps)]);

  // A deposits 1M MIA into 250 rung; activate; cross sells ~all but dust.
  await call('A deposits 1M@250', A, R[250], 'deposit', [Cl.uint(1000000n * M)]);
  for (const who of APPROVERS) {
    if ((await read(BASE, `(executed-at '${PROPOSAL})`)) !== 'none') break;
    await call(`signal ${who}`, who, DIRECT, 'direct-execute', [p(PROPOSAL)]);
  }
  const par = uint(await read(BOOK, '(get-par-scaled)'));
  console.log('par', par.toString());
  await advance(1008);
  // budget = full ask minus 2000 micro-MIA worth -> leaves ~2000 micro unsold
  const fullAsk = ask(1000000n * M, par, 250);
  const budget = fullAsk - (2000n * par * 9750n / (PS * 10000n)) - 1000000n; // slack handled below by cross result
  await call('FUNDER sends budget', FUNDER, SEND, 'send', [Cl.uint(budget), p(BOOK)]);
  const cross = await call('crossBook A', C, BOOK, 'cross-book');
  console.log('cross result', String(cross));
  const leftOffer = await offer(R[250]);
  console.log('offer after', leftOffer);
  const leftAmt = field(leftOffer, 'amount');
  console.log('leftAmt micro', leftAmt && leftAmt.toString());
  const stA = await state(R[250]);
  console.log('rung state after cross (pre-sync)', stA);

  // B joins AFTER the partial fill, BEFORE A claims. This is the brief's named case.
  await call('B deposits 100k@250 after partial fill', B, R[250], 'deposit', [Cl.uint(100000n * M)]);
  const stB = await state(R[250]);
  console.log('rung state after B join', stB);
  const posB = await read(R[250], `(get-position '${B})`);
  console.log('B position', posB);
  const posA = await read(R[250], `(get-position '${A})`);
  console.log('A position (should hold fill proceeds; mia~left share)', posA);
  const offerAfterB = await offer(R[250]);
  console.log('offer after B', offerAfterB);

  // A claims; B must get NO proceeds from the pre-join fill.
  const bStx0 = await stx(B);
  await call('A claims', A, DISPATCH, 'claim', [rungs([R[250]])]);
  const aPos = await read(R[250], `(get-position '${A})`);
  console.log('A position after claim', aPos);
  const bPos = await read(R[250], `(get-position '${B})`);
  console.log('B position after A claim', bPos);
  check('B got no STX from pre-join fill', await stx(B), bStx0);

  // B withdraws everything; must recover ~100k MIA only.
  const bMia0 = await mia(B);
  const wres = await call('B withdraws all', B, DISPATCH, 'withdraw', [alloc([[R[250], 100000000n * M]])]);
  console.log('B withdraw res', String(wres));
  const bDelta = (await mia(B)) - bMia0;
  console.log('B MIA delta', bDelta.toString(), 'expected ~100000000000000');
  check('B recovered ~100k MIA', bDelta, v => String(v) >= '99999999999900' && String(v) <= '100000000000000');
  const bPos2 = await read(R[250], `(get-position '${B})`);
  console.log('B position after withdraw', bPos2);
  check('B position zero after withdraw', bPos2, v => !String(v).includes('(shares u0') ? false : String(v).includes('u0'));

  // A withdraws remainder.
  const aMia0 = await mia(A);
  await call('A withdraws all', A, DISPATCH, 'withdraw', [alloc([[R[250], 100000000n * M]])]);
  console.log('A MIA delta', ((await mia(A)) - aMia0).toString());
  console.log('rung MIA bal', (await mia(R[250])).toString());
  console.log('offer final', await offer(R[250]));
  console.log('FINAL state', await state(R[250]));

  // --- Probe 2: rescale path. Fresh rung 500: deposit 1M, cross 99.99% leaving < MINT_FLOOR/SCALE fraction?
  // MINT_FLOOR=1e9, SCALE=1e12, ratio 1e-3 -> rescale when new-index < 1e9 i.e. <0.1% remains.
  // Leave 500 micro-MIA (5e8 micro? careful: amounts are micro-MIA). 1M MIA = 1e12 micro. 0.1% = 1e9 micro = 1000 MIA.
  // Leave ~500 MIA = 5e8 micro < 1e9 -> triggers rescale branch in sync (if new-index < MINT_FLOOR but >= MINT_FLOOR/RESCALE=1e6).
  await call('A deposits 1M@500', A, R[500], 'deposit', [Cl.uint(1000000n * M)]);
  const par2 = uint(await read(BOOK, '(get-par-scaled)'));
  const ask500 = ask(1000000n * M, par2, 500);
  const leave500 = 500n * M; // unsold
  // budget to buy (1M-500) MIA at 95% of par approx: ask for taken amount
  const budget500 = ask(1000000n * M - leave500, par2, 500) + 10n;
  await call('FUNDER sends budget500', FUNDER, SEND, 'send', [Cl.uint(budget500), p(BOOK)]);
  await advance(2);
  const cross500 = await call('crossBook 500 (rescale probe)', C, BOOK, 'cross-book');
  console.log('cross500', String(cross500));
  console.log('offer500', await offer(R[500]));
  console.log('state500 pre-sync', await state(R[500]));
  await call('sync 500 triggers rescale?', C, R[500], 'sync');
  console.log('state500 post-sync', await state(R[500]));
  console.log('posA500', await read(R[500], `(get-position '${A})`));
  // A claims+withdraws; check conservation: A should recover ~500 MIA unsold + STX for sold.
  const aStx500_0 = await stx(A);
  await call('A claims 500', A, R[500], 'claim');
  console.log('A STX delta 500', ((await stx(A)) - aStx500_0).toString());
  const aMia500_0 = await mia(A);
  await call('A withdraws 500', A, R[500], 'withdraw', [Cl.uint(100000000n * M)]);
  console.log('A MIA delta 500', ((await mia(A)) - aMia500_0).toString());
  console.log('rung500 MIA bal', (await mia(R[500])).toString(), 'offer', await offer(R[500]));
  const st500 = await state(R[500]);
  console.log('FINAL500', st500);
  check('500 rung drained', await mia(R[500]), v => Number(v) <= 100);

  report.status = 'passed'; save();
  console.log(`DONE ${report.url}`);
}
main().catch(e => { report.status = 'failed'; report.error = String(e.stack || e); save(); console.error(e); process.exitCode = 1; });
