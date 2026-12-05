import { initializeTestEnvironment, assertSucceeds as ok, assertFails as no } from '@firebase/rules-unit-testing';
import fs from 'fs';
import firebase from 'firebase/compat/app';
import 'firebase/compat/firestore';
const FV = firebase.firestore.FieldValue;
const env = await initializeTestEnvironment({ projectId: 'demo-ta35', firestore: { rules: fs.readFileSync(new URL('../firestore.rules', import.meta.url),'utf8'), host:'127.0.0.1', port:8181 } });
await env.withSecurityRulesDisabled(async c => {
  const d = c.firestore();
  await d.doc('users/bob').set({ cash: 30000, username:'bob' });
  await d.doc('stock_posts/p1').set({ userId:'bob', content:'hi', likes:[], likeCount:0, commentCount:0 });
  await d.doc('stock_posts/p1/comments/c1').set({ userId:'alice', content:'x', likes:[], likeCount:0 });
  await d.doc('stock_posts/p1/comments/c2').set({ userId:'carol', content:'y' });
  await d.doc('leaderboard/bob').set({ userId:'bob', returnPercent: 5 });
  await d.doc('price_history/old').set({ stockId:'TEVA', price:1, timestamp: Date.now() - 400*864e5 });
  await d.doc('price_history/new').set({ stockId:'TEVA', price:1, timestamp: Date.now() });
});
const A = env.authenticatedContext('alice').firestore();
const B = env.authenticatedContext('bob').firestore();
const anon = env.unauthenticatedContext().firestore();
let pass=0, fail=0;
async function t(name, p){ try { await p; pass++; } catch(e){ fail++; console.log('FAIL', name, e.message.split('\n')[0]); } }
// own data
await t('alice writes own user doc', ok(A.doc('users/alice').set({cash:1,username:'alice'},{merge:true})));
await t('alice update own', ok(A.doc('users/alice').update({cash:2})));
await t('alice reads bob profile', ok(A.doc('users/bob').get()));
await t('alice cannot write bob', no(A.doc('users/bob').update({cash:1e9})));
await t('anon cannot read', no(anon.doc('users/bob').get()));
await t('users query', ok(A.collection('users').where('username','>=','b').where('username','<=','b').get()));
await t('users limit', ok(A.collection('users').limit(50).get()));
for (const sub of ['activity','bookmarks','saved_calculations','real_holdings']) {
  await t('own '+sub, ok(A.collection('users/alice/'+sub).add({x:1})));
  await t('other '+sub+' read', no(A.collection('users/bob/'+sub).get()));
}
await t('publicProfiles own', ok(A.doc('publicProfiles/alice').set({username:'alice'},{merge:true})));
await t('publicProfiles other', no(A.doc('publicProfiles/bob').set({username:'x'})));
await t('publicProfiles query', ok(A.collection('publicProfiles').where('username','>=','a').get()));
// follow
await t('follow: target followers', ok(A.doc('users/bob/followers/alice').set({userId:'alice'})));
await t('follow: my following', ok(A.doc('users/alice/following/bob').set({userId:'bob'})));
await t('fake follower', no(A.doc('users/bob/followers/carol').set({userId:'carol'})));
await t('unfollow', ok(A.doc('users/bob/followers/alice').delete()));
await t('read bob followers', ok(A.collection('users/bob/followers').get()));
// notifications
await t('notify bob', ok(A.collection('users/bob/notifications').add({type:'like', read:false})));
await t('read bob notifs', no(A.collection('users/bob/notifications').get()));
await t('own notifs read', ok(B.collection('users/bob/notifications').get()));
// crown
await t('crown_history add', ok(A.collection('users/bob/crown_history').add({daysHeld:1})));
await t('crown_history read', ok(A.collection('users/bob/crown_history').get()));
// leaderboard
await t('lb own set', ok(A.doc('leaderboard/alice').set({userId:'alice', returnPercent:3, updatedAt: FV.serverTimestamp()},{merge:true})));
await t('lb query', ok(A.collection('leaderboard').orderBy('returnPercent','desc').limit(10).get()));
await t('lb crown other', ok(A.doc('leaderboard/bob').update({crownDays:1, currentMedal:{emoji:'x'}})));
await t('lb other returnPercent', no(A.doc('leaderboard/bob').update({returnPercent: 999})));
await t('lb_state set', ok(A.doc('leaderboard_state/current').set({topUserId:'bob', topDisplayName:'b', crownDays:1, crownStartDate:'d', lastCheckDate:'d'})));
await t('lb_state merge', ok(A.doc('leaderboard_state/current').set({topUserId:'bob', crownDays:2, lastCheckDate:'e'},{merge:true})));
await t('lb_state junk', no(A.doc('leaderboard_state/current').set({evil:1},{merge:true})));
// season 2 leaderboard
await t('s2 own create', ok(A.doc('leaderboard_s2/alice').set({userId:'alice', returnPercent:0, portfolioValue:30000, seasonStartValue:30000, updatedAt: FV.serverTimestamp()})));
await t('s2 own update', ok(A.doc('leaderboard_s2/alice').set({userId:'alice', returnPercent:4.2, portfolioValue:31260, updatedAt: FV.serverTimestamp()},{merge:true})));
await t('s2 move own start', no(A.doc('leaderboard_s2/alice').set({seasonStartValue:1},{merge:true})));
await t('s2 other writes', no(B.doc('leaderboard_s2/alice').set({returnPercent:999},{merge:true})));
await t('s2 crown by other', ok(B.doc('leaderboard_s2/alice').update({crownDays:1})));
await t('s2 query', ok(B.collection('leaderboard_s2').orderBy('returnPercent','desc').limit(10).get()));
await t('state season2', ok(A.doc('leaderboard_state/season2').set({topUserId:'alice', crownDays:1, crownStartDate:'d', lastCheckDate:'d', topDisplayName:'a'})));
// daily game scores ("שוק חי")
{
  const D = 'daily_lm/2026-12-04/scores/';
  const good = { userId:'alice', name:'alice', avatar:'🦊', diff:2.9, ret:2.7, idx:-0.2, squares:'wlwwlwll', stars:2, at: FV.serverTimestamp() };
  await t('daily spoof uid', no(A.doc(D+'alice').set({ ...good, userId:'bob' })));
  await t('daily for someone else', no(A.doc(D+'bob').set({ ...good, userId:'bob' })));
  await t('daily extra field', no(A.doc(D+'alice').set({ ...good, admin:true })));
  await t('daily bad squares', no(A.doc(D+'alice').set({ ...good, squares:'wwww' })));
  await t('daily diff out of range', no(A.doc(D+'alice').set({ ...good, diff: 500 })));
  await t('daily stars not int', no(A.doc(D+'alice').set({ ...good, stars: 2.5 })));
  await t('daily client time', no(A.doc(D+'alice').set({ ...good, at: new Date() })));
  await t('daily bad date', no(A.doc('daily_lm/today/scores/alice').set(good)));
  await t('daily own create', ok(A.doc(D+'alice').set(good)));
  await t('daily no overwrite', no(A.doc(D+'alice').set({ ...good, diff: 9 })));
  await t('daily no update', no(A.doc(D+'alice').update({ diff: 9 })));
  await t('daily no delete', no(A.doc(D+'alice').delete()));
  await t('daily read friend', ok(B.doc(D+'alice').get()));
  await t('daily top query', ok(B.collection('daily_lm/2026-12-04/scores').orderBy('diff','desc').limit(20).get()));
  await t('daily anon read', no(anon.doc(D+'alice').get()));
}
// posts
await t('post create', ok(A.collection('stock_posts').add({userId:'alice', content:'a', likes:[], likeCount:0})));
await t('post spoof', no(A.collection('stock_posts').add({userId:'bob', content:'a'})));
await t('like', ok(A.doc('stock_posts/p1').update({likes: FV.arrayUnion('alice'), likeCount: FV.increment(1)})));
await t('react', ok(A.doc('stock_posts/p1').update({['reactions.🔥']: FV.arrayUnion('alice')})));
await t('report', ok(A.doc('stock_posts/p1').update({reports: FV.arrayUnion('alice')})));
await t('hide', ok(A.doc('stock_posts/p1').update({hidden: true})));
await t('edit others content', no(A.doc('stock_posts/p1').update({content:'pwn'})));
await t('comment add', ok(A.collection('stock_posts/p1/comments').add({userId:'alice', content:'c'})));
await t('commentCount', ok(A.doc('stock_posts/p1').update({commentCount: FV.increment(1)})));
await t('comment like', ok(B.doc('stock_posts/p1/comments/c1').update({likes: FV.arrayUnion('bob'), likeCount: FV.increment(1)})));
await t('comment edit other', no(B.doc('stock_posts/p1/comments/c1').update({content:'hacked'})));
await t('delete others comment (not post owner)', no(A.doc('stock_posts/p1/comments/c2').delete()));
await t('posts query', ok(A.collection('stock_posts').limit(50).get()));
await t('delete others post', no(A.doc('stock_posts/p1').delete()));
await t('post owner deletes comments', ok(B.doc('stock_posts/p1/comments/c2').delete()));
await t('post owner deletes post', ok(B.doc('stock_posts/p1').delete()));
// price history
await t('ph add', ok(A.collection('price_history').add({stockId:'TEVA', price:1, timestamp: Date.now()})));
await t('ph del old', ok(A.doc('price_history/old').delete()));
await t('ph del new', no(A.doc('price_history/new').delete()));
// exit terminal
await t('exit own', ok(A.doc('exitTerminal/alice').set({x:1})));
await t('exit other', no(A.doc('exitTerminal/bob').get()));
await t('unknown coll', no(A.collection('random').add({x:1})));
// ---- admins, traffic stats, the price-sample lock ----
{
  const fmt = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem', year: 'numeric', month: '2-digit', day: '2-digit' });
  const today = fmt.format(new Date()), slotNow = Math.floor(Date.now() / 3600000);
  await env.withSecurityRulesDisabled(async c => {
    const d = c.firestore();
    await d.doc('admins/carol').set({ role: 'owner' });
    await d.doc('stats/' + today + '_1').set({ d: today, k: { uv: 3 } });
    await d.doc('stats_devices/oldbrowser123456').set({ first: '2026-11-01', last: today, days: 3, src: 'campus', dev: 'ios', pwa: false });
    await d.doc('meta/price_history').set({ slot: slotNow - 1, at: new Date() });
  });
  const C = env.authenticatedContext('carol').firestore();
  await t('admin reads own admin doc', ok(C.doc('admins/carol').get()));
  await t('others cannot read admin doc', no(A.doc('admins/carol').get()));
  await t('no one makes themselves admin', no(A.doc('admins/alice').set({ role: 'owner' })));
  // stats counters: anyone writes, admins read
  const S = 'stats/' + today + '_2';
  await t('anon stats write', ok(anon.doc(S).set({ d: today, k: { uv: FV.increment(1), ses: FV.increment(1) }, pv: { market: FV.increment(2) }, hr: { '13': FV.increment(1) } }, { merge: true })));
  await t('anon stats add more', ok(anon.doc(S).set({ d: today, ctl: { click_home_card: FV.increment(1) } }, { merge: true })));
  await t('signed-in stats write', ok(A.doc(S).set({ d: today, k: { au: FV.increment(1) } }, { merge: true })));
  await t('stats d must match id', no(anon.doc(S).set({ d: '2026-01-01' }, { merge: true })));
  await t('stats old day', no(anon.doc('stats/2025-01-01_2').set({ d: '2025-01-01', k: { uv: 1 } })));
  await t('stats bad id', no(anon.doc('stats/' + today + '_x').set({ d: today })));
  await t('stats unknown group', no(anon.doc(S).set({ d: today, evil: { a: 1 } }, { merge: true })));
  const big = {}; for (let i = 0; i < 81; i++) big['p' + i] = 1;
  await t('stats map too big', no(anon.doc('stats/' + today + '_3').set({ d: today, pv: big })));
  await t('stats no delete', no(C.doc(S).delete()));
  await t('anon cannot read stats', no(anon.doc(S).get()));
  await t('user cannot read stats', no(A.doc(S).get()));
  await t('admin reads stats', ok(C.collection('stats').where('d', '>=', '2026-11-01').get()));
  // device records
  const dev = { first: today, last: today, days: 1, src: 'campus', dev: 'android', pwa: false };
  await t('anon device create', ok(anon.doc('stats_devices/newbrowser123456').set(dev)));
  await t('device bad id', no(anon.doc('stats_devices/NOPE').set(dev)));
  await t('device create days 5', no(anon.doc('stats_devices/fakebrowser12345').set({ ...dev, days: 5 })));
  await t('device extra key', no(anon.doc('stats_devices/fakebrowser12346').set({ ...dev, name: 'x' })));
  await t('anon device acct', no(anon.doc('stats_devices/fakebrowser12347').set({ ...dev, acct: true })));
  await t('device next day', ok(anon.doc('stats_devices/oldbrowser123456').set({ last: today, days: FV.increment(1), pwa: true }, { merge: true })));
  await t('device days jump', no(anon.doc('stats_devices/oldbrowser123456').set({ days: 9 }, { merge: true })));
  await t('device src change', no(anon.doc('stats_devices/oldbrowser123456').set({ src: 'spam' }, { merge: true })));
  await t('signed-in device acct', ok(A.doc('stats_devices/oldbrowser123456').set({ acct: true }, { merge: true })));
  await t('anon device acct flip', no(anon.doc('stats_devices/oldbrowser123456').set({ acct: false }, { merge: true })));
  await t('user cannot read devices', no(A.collection('stats_devices').get()));
  await t('admin reads devices', ok(C.collection('stats_devices').where('last', '>=', today).get()));
  // price-sample lock and fixed sample ids
  const L = 'meta/price_history';
  await t('lock read', ok(A.doc(L).get()));
  await t('lock anon', no(anon.doc(L).set({ slot: slotNow, at: FV.serverTimestamp() })));
  await t('lock future slot', no(A.doc(L).set({ slot: slotNow + 5, at: FV.serverTimestamp() })));
  await t('lock client time', no(A.doc(L).set({ slot: slotNow, at: new Date() })));
  await t('lock take hour', ok(A.doc(L).set({ slot: slotNow, at: FV.serverTimestamp() })));
  await t('lock same hour again', no(B.doc(L).set({ slot: slotNow, at: FV.serverTimestamp() })));
  await t('lock backwards', no(B.doc(L).set({ slot: slotNow - 3, at: FV.serverTimestamp() })));
  await t('ph hourly sample', ok(A.doc('price_history/TEVA_' + slotNow).set({ stockId: 'TEVA', price: 1, timestamp: Date.now() })));
  await t('ph same hour twice', no(B.doc('price_history/TEVA_' + slotNow).set({ stockId: 'TEVA', price: 2, timestamp: Date.now() })));
  // counting through the REST API, as the app does (fsCount)
  const jwt = uid => { const b = o => Buffer.from(JSON.stringify(o)).toString('base64url'); const now = Math.floor(Date.now() / 1000);
    return b({ alg: 'none', typ: 'JWT' }) + '.' + b({ iss: 'https://securetoken.google.com/demo-ta35', aud: 'demo-ta35', auth_time: now, user_id: uid, sub: uid, iat: now, exp: now + 3600, firebase: { sign_in_provider: 'password' } }) + '.'; };
  const count = async (uid, parent, collectionId, where) => {
    const body = { structuredAggregationQuery: { structuredQuery: { from: [{ collectionId }], ...(where ? { where } : {}) }, aggregations: [{ alias: 'n', count: {} }] } };
    const r = await fetch('http://127.0.0.1:8181/v1/projects/demo-ta35/databases/(default)/documents' + parent + ':runAggregationQuery', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + jwt(uid) }, body: JSON.stringify(body) });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const out = await r.json(); return Number(out.find(x => x.result).result.aggregateFields.n.integerValue);
  };
  await env.withSecurityRulesDisabled(async c => {
    const d = c.firestore();
    for (const [u, r] of [['u1', 12.5], ['u2', 3], ['u3', -2], ['alice', 1]]) await d.doc('leaderboard_s2/' + u).set({ userId: u, returnPercent: r });
  });
  const gt = v => ({ fieldFilter: { field: { fieldPath: 'returnPercent' }, op: 'GREATER_THAN', value: { doubleValue: v } } });
  await t('count board (user)', count('alice', '', 'leaderboard_s2').then(n => { if (n !== 4) throw new Error('got ' + n); }));
  await t('count above me (user)', count('alice', '', 'leaderboard_s2', gt(1)).then(n => { if (n !== 2) throw new Error('got ' + n); }));
  await t('count followers (user)', count('alice', '/users/bob', 'followers'));
  await t('count devices (admin)', count('carol', '', 'stats_devices', { fieldFilter: { field: { fieldPath: 'last' }, op: 'GREATER_THAN_OR_EQUAL', value: { stringValue: today } } }).then(n => { if (n !== 2) throw new Error('got ' + n); }));
  await t('count devices (user refused)', count('alice', '', 'stats_devices').then(() => { throw new Error('allowed'); }, e => { if (!/403/.test(e.message)) throw e; }));
  await t('count users (admin)', count('carol', '', 'users'));
}
// ---- season board: no instant cheating ----
{
  const LB = 'leaderboard_s2/';
  const entry = (uid, start, value, extra) => ({ userId: uid, displayName: uid, portfolioValue: value, seasonStartValue: start,
    returnPercent: (value - start) / start * 100, stockCount: 1, updatedAt: FV.serverTimestamp(), ...extra });
  const Dd = env.authenticatedContext('dave').firestore(), Ee = env.authenticatedContext('erin').firestore();
  await t('lb new entry at 0%', ok(Dd.doc(LB + 'dave').set(entry('dave', 30000, 30000, { seasonStartedAt: FV.serverTimestamp() }))));
  await t('lb new entry not at 0%', no(Ee.doc(LB + 'erin').set(entry('erin', 30000, 60000))));
  await t('lb tiny start', no(Ee.doc(LB + 'erin').set(entry('erin', 10, 10))));
  await t('lb fake return', no(Dd.doc(LB + 'dave').set({ ...entry('dave', 30000, 31000), returnPercent: 250 }, { merge: true })));
  await t('lb normal move', ok(Dd.doc(LB + 'dave').set(entry('dave', 30000, 32400), { merge: true })));
  await t('lb jump +100%', no(Dd.doc(LB + 'dave').set(entry('dave', 30000, 62400), { merge: true })));
  await t('lb move season start', no(Dd.doc(LB + 'dave').set(entry('dave', 1000, 3000), { merge: true })));
  await t('lb client time', no(Dd.doc(LB + 'dave').set({ ...entry('dave', 30000, 32500), updatedAt: new Date() }, { merge: true })));
  await t('lb a fall is fine', ok(Dd.doc(LB + 'dave').set(entry('dave', 30000, 20000), { merge: true })));
  await t('lb other user', no(Ee.doc(LB + 'dave').set(entry('dave', 30000, 30000), { merge: true })));
  await t('lb crown by others', ok(Ee.doc(LB + 'dave').update({ crownDays: 3, currentMedal: 'gold' })));
  // after a week away, a bigger move is allowed
  await env.withSecurityRulesDisabled(c => c.firestore().doc(LB + 'dave').update({ updatedAt: new Date(Date.now() - 7 * 864e5) }));
  await t('lb week later +60%', ok(Dd.doc(LB + 'dave').set(entry('dave', 30000, 38000), { merge: true })));
  await env.withSecurityRulesDisabled(c => c.firestore().doc(LB + 'dave').update({ updatedAt: new Date(Date.now() - 300 * 864e5) }));
  await t('lb over 300% cap', no(Dd.doc(LB + 'dave').set(entry('dave', 30000, 130000), { merge: true })));
  // an entry from before the rules, without a season start, may set one at 0%
  await env.withSecurityRulesDisabled(c => c.firestore().doc(LB + 'erin').set({ userId: 'erin', returnPercent: 4 }));
  await t('lb old entry gets a start', ok(Ee.doc(LB + 'erin').set(entry('erin', 30000, 30000), { merge: true })));
  await t('lb delete own', ok(Ee.doc(LB + 'erin').delete()));
  // counting with two equality filters, as the stock page does
  await env.withSecurityRulesDisabled(async c => { const d = c.firestore();
    await d.doc('stock_posts/q1').set({ userId: 'u1', stockId: 'TEVA' }); await d.doc('stock_posts/q2').set({ userId: 'u1', stockId: 'TEVA', hidden: true }); });
  const jwt = uid => { const b = o => Buffer.from(JSON.stringify(o)).toString('base64url'); const now = Math.floor(Date.now() / 1000);
    return b({ alg: 'none', typ: 'JWT' }) + '.' + b({ iss: 'https://securetoken.google.com/demo-ta35', aud: 'demo-ta35', auth_time: now, user_id: uid, sub: uid, iat: now, exp: now + 3600, firebase: { sign_in_provider: 'password' } }) + '.'; };
  const eq = (f, v) => ({ fieldFilter: { field: { fieldPath: f }, op: 'EQUAL', value: v } });
  const body = { structuredAggregationQuery: { structuredQuery: { from: [{ collectionId: 'stock_posts' }], where: { compositeFilter: { op: 'AND', filters: [eq('stockId', { stringValue: 'TEVA' }), eq('hidden', { booleanValue: true })] } } }, aggregations: [{ alias: 'n', count: {} }] } };
  await t('count hidden posts of a stock', fetch('http://127.0.0.1:8181/v1/projects/demo-ta35/databases/(default)/documents:runAggregationQuery', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + jwt('alice') }, body: JSON.stringify(body) })
    .then(r => r.json()).then(o => { const n = Number(o.find(x => x.result).result.aggregateFields.n.integerValue); if (n !== 1) throw new Error('got ' + n); }));
}
console.log(`passed ${pass}, failed ${fail}`);
await env.cleanup(); process.exit(fail?1:0);
