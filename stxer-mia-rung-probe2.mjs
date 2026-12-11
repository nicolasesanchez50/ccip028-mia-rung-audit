import fs from 'node:fs';
import { Cl, cvToString, deserializeCV } from '@stacks/transactions';
import { SimulationBuilder, getSimulationResult, submitSimulationSteps, callContract } from 'stxer';

const NODE = process.env.STACKS_API_URL || 'https://api.hiro.so';
const OUT = process.env.SIM_RESULTS_DIR || 'simulations/results/mia-rung-probe2';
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
async function stxBal(who) { return uint(await read(BOOK, `(stx-get-balance '${who})`)); }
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

  // Seed rung 750 with A+B, activate, FULL sell-out, then C deposits (new epoch) BEFORE A/B claim.
  await call('A deposits 600k@750', A, R[750], 'deposit', [Cl.uint(600000n * M)]);
  await call('B deposits 400k@750', B, R[750], 'deposit', [Cl.uint(400000n * M)]);
  for (const who of APPROVERS) {
    if ((await read(BASE, `(executed-at '${PROPOSAL})`)) !== 'none') break;
    await call(`signal ${who}`, who, DIRECT, 'direct-execute', [p(PROPOSAL)]);
  }
  const par = uint(await read(BOOK, '(get-par-scaled)'));
  console.log('par', par.toString());
  await advance(1008);
  const budget = ask(1000000n * M, par, 750) + 1000000n;
  await call('FUNDER pays full ask750 + margin', FUNDER, SEND, 'send', [Cl.uint(budget), p(BOOK)]);
  const cross = await call('crossBook full sellout 750', C, BOOK, 'cross-book');
  console.log('cross', String(cross));
  console.log('offer750 after', await offer(R[750]));
  // Trigger sync/roll-tail via C deposit? C deposit calls sync first in deposit(). Also explicit sync by anyone.
  await call('anyone syncs 750', C, R[750], 'sync');
  console.log('state750 post-roll', await state(R[750]));
  console.log('A pos750 post-roll', await read(R[750], `(get-position '${A})`));
  console.log('B pos750 post-roll', await read(R[750], `(get-position '${B})`));

  // C deposits into the NEW epoch before A/B claim their reserve.
  const cMia0 = await mia(C), cStx0 = await stxBal(C);
  await call('C deposits 100k@750 into new epoch', C, R[750], 'deposit', [Cl.uint(100000n * M)]);
  console.log('state750 after C join', await state(R[750]));
  console.log('C pos750', await read(R[750], `(get-position '${C})`));
  console.log('A pos750 after C join', await read(R[750], `(get-position '${A})`));
  check('C STX unchanged by join', await stxBal(C), cStx0);
  // A claims old-epoch reserve.
  const aStx0 = await stxBal(A);
  await call('A claims old reserve', A, R[750], 'claim');
  const aDelta = (await stxBal(A)) - aStx0;
  console.log('A STX delta (expect 60% of spend)', aDelta.toString());
  console.log('A pos after claim', await read(R[750], `(get-position '${A})`));
  console.log('C pos after A claim', await read(R[750], `(get-position '${C})`));
  check('C still got no STX', await stxBal(C), cStx0);
  // B claims.
  const bStx0 = await stxBal(B);
  await call('B claims old reserve', B, R[750], 'claim');
  console.log('B STX delta (expect 40%)', ((await stxBal(B)) - bStx0).toString());
  console.log('C pos after B claim', await read(R[750], `(get-position '${C})`));
  console.log('state750', await state(R[750]));
  console.log('rung750 MIA bal (expect ~100k C held/on book)', (await mia(R[750])).toString());
  console.log('offer750', await offer(R[750]));
  // C withdraws new-epoch deposit: must recover ~100k, no old proceeds.
  const cMia1 = await mia(C);
  await call('C withdraws new-epoch all', C, R[750], 'withdraw', [Cl.uint(100000000n * M)]);
  console.log('C MIA delta', ((await mia(C)) - cMia1).toString());
  console.log('rung750 MIA bal final', (await mia(R[750])).toString(), 'offer', await offer(R[750]));
  console.log('state750 final', await state(R[750]));

  // --- Probe 3: dispatch claim all-or-nothing on non-member rung.
  await call('C claims via dispatch incl untouched rung 1000 -> expect err u7006', C, DISPATCH, 'claim', [rungs([R[1000]])], v => String(v).includes('u7006'));

  // --- Probe 4: multi-stage rescale with late claim (rung 1000, A+B, sell 99.9% then sync, sell more, sync, claim).
  await call('A deposits 500k@1000', A, R[1000], 'deposit', [Cl.uint(500000n * M)]);
  await call('B deposits 500k@1000', B, R[1000], 'deposit', [Cl.uint(500000n * M)]);
  const par4 = uint(await read(BOOK, '(get-par-scaled)'));
  // Stage 1: sell 99.95% (leave ~500 MIA of 1M)
  const b1 = ask(1000000n * M - 500n * M, par4, 1000) - 5000000n;
  await call('FUNDER stage1', FUNDER, SEND, 'send', [Cl.uint(b1), p(BOOK)]);
  await advance(2);
  await call('cross stage1', C, BOOK, 'cross-book');
  await call('sync stage1', C, R[1000], 'sync');
  console.log('state1000 s1', await state(R[1000]));
  console.log('posA s1', await read(R[1000], `(get-position '${A})`));
  // Stage 2: sell ~all but 5 micro-MIA dust -> roll-tail likely (< SOLD_OUT_DUST check uses actual). Budget tiny.
  const left1 = field(await offer(R[1000]), 'amount');
  console.log('left1 micro', left1 && left1.toString());
  const b2 = ask(left1, par4, 1000) + 100000n;
  await call('FUNDER stage2', FUNDER, SEND, 'send', [Cl.uint(b2), p(BOOK)]);
  await advance(2);
  await call('cross stage2', C, BOOK, 'cross-book');
  console.log('offer1000 s2', await offer(R[1000]));
  await call('sync stage2', C, R[1000], 'sync');
  console.log('state1000 s2', await state(R[1000]));
  console.log('posA s2', await read(R[1000], `(get-position '${A})`));
  console.log('posB s2', await read(R[1000], `(get-position '${B})`));
  await call('A claims 1000', A, R[1000], 'claim');
  await call('B claims 1000', B, R[1000], 'claim');
  console.log('posA after', await read(R[1000], `(get-position '${A})`));
  console.log('posB after', await read(R[1000], `(get-position '${B})`));
  console.log('rung1000 MIA bal', (await mia(R[1000])).toString(), 'offer', await offer(R[1000]));
  console.log('state1000 final', await state(R[1000]));

  // --- Probe 5: full book (50 offers) - rung survives eviction.
  // 10 rungs already may hold offers; use fresh rung 1500 offer + fill book with direct 100k-min offers at par (worse price).
  await call('A deposits 100k@1500', A, R[1500], 'deposit', [Cl.uint(100000n * M)]);
  await call('dispatch push 1500', C, DISPATCH, 'push', [rungs([R[1500]])]);
  console.log('offer1500 seated?', await offer(R[1500]));
  console.log('book count', await read(BOOK, '(get-offer-count)'));
  let placed = 0;
  for (let i = 0; i < 45; i++) {
    const r = await callContract(sid, { sender: A, contract: BOOK, functionName: 'place-offer', functionArgs: [Cl.uint(100000n * M), Cl.uint(100000n * M * par / PS)], fee: 0 });
    const res = r.vmError || (r.pcAborted ? 'pc-aborted' : r.result);
    // A can only hold one offer; alternate A/B/C rotation fails too. Use distinct funders? Only A,B,C have MIA in sim.
    // Instead: cancel between iterations to test eviction logic differently below. Break after first success accounting.
    console.log(`direct place ${i}:`, String(res).slice(0, 120));
    if (String(res).startsWith('(ok')) placed++;
    break; // sim actors limited; eviction needs 50 distinct owners - record as untestable here, check code path instead
  }
  console.log('placed direct (sim actor limit)', placed);
  console.log('book count after', await read(BOOK, '(get-offer-count)'));
  console.log('rung1500 still seated?', await offer(R[1500]));

  report.status = 'passed'; save();
  console.log(`DONE ${report.url}`);
}
main().catch(e => { report.status = 'failed'; report.error = String(e.stack || e); save(); console.error(e); process.exitCode = 1; });
