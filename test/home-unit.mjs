// 首屏（#home）的纯函数与端点单测，不起进程：
//   额度解析（Kimi / 智谱真实形状）、认家数、查询降级、花费聚合、待办裁剪、响应组装。
// 运行: node test/home-unit.mjs
import assert from 'node:assert/strict';

let passed = 0;
const failures = [];
function check(name, fn) {
  try { fn(); passed++; console.log(`  ✓ ${name}`); }
  catch (e) { failures.push(name); console.log(`  ✗ ${name} — ${e.message}`); }
}
async function checkAsync(name, fn) {
  try { await fn(); passed++; console.log(`  ✓ ${name}`); }
  catch (e) { failures.push(name); console.log(`  ✗ ${name} — ${e.message}`); }
}
const group = (title) => console.log(`\n— ${title} —`);

const { detectQuotaKind, parseKimiQuota, parseZhipuQuota, queryQuota, _resetQuotaCache } = await import('../lib/quota.mjs');

// Kimi 真实形状（2026-10-31 用线上凭证实测）：窗口类型在 limits[].window，
// 数字是字符串，**没有**顶层 usage 字段。
const KIMI = {
  limits: [
    { window: { duration: 300, timeUnit: 'TIME_UNIT_MINUTE' },
      detail: { limit: '100', used: '38', remaining: '62', resetTime: '2026-10-31T11:22:43.630264Z' } },
    { window: { duration: 7, timeUnit: 'TIME_UNIT_DAY' },
      detail: { limit: '100', used: '60', remaining: '40', resetTime: '2026-11-04T00:00:00Z' } },
  ],
};

group('Kimi 额度解析');
check('两档：5 小时在前、周在后', () => {
  const t = parseKimiQuota(KIMI);
  assert.deepEqual(t.map((x) => x.name), ['five_hour', 'weekly_limit']);
  assert.equal(t[0].remainingPct, 62);
  assert.equal(t[1].remainingPct, 40);
  assert.equal(t[1].resetsAt, '2026-11-04T00:00:00Z');
});
check('字符串数字按数字解析（剩余 40/100 不是拼接）', () => {
  const t = parseKimiQuota({ usage: { limit: '100', remaining: '40' } });
  assert.equal(t[0].remainingPct, 40);
  assert.equal(typeof t[0].remainingPct, 'number');
});
check('窗口类型来自 window（300 分钟 → 5 小时，7 天 → 周）', () => {
  const t = parseKimiQuota(KIMI);
  assert.equal(t[0].name, 'five_hour');
  assert.equal(t[1].name, 'weekly_limit');
  assert.equal(t[0].remainingPct, 62);
  assert.equal(t[1].remainingPct, 40);
});
check('只有一条 limits → 只有 5 小时档（不凭空造周档）', () => {
  const t = parseKimiQuota({ limits: [KIMI.limits[0]] });
  assert.deepEqual(t.map((x) => x.name), ['five_hour']);
});
check('window 缺失时按顺序兜底（第一条 5 小时、第二条周）', () => {
  const t = parseKimiQuota({ limits: [
    { detail: { limit: '100', remaining: '80' } },
    { detail: { limit: '100', remaining: '30' } },
  ] });
  assert.deepEqual(t.map((x) => x.name), ['five_hour', 'weekly_limit']);
});
check('顶层 usage（旧形状）仅在没有 limits 时当周额度', () => {
  assert.deepEqual(parseKimiQuota({ usage: { limit: '10', remaining: '5' } }).map((x) => x.name), ['weekly_limit']);
});
check('limit 为 0 时不产生 NaN', () => {
  const t = parseKimiQuota({ limits: [{ window: { duration: 300, timeUnit: 'TIME_UNIT_MINUTE' }, detail: { limit: '0', remaining: '0' } }] });
  assert.equal(t[0].remainingPct, 0);
});
check('空响应返回空数组', () => {
  assert.deepEqual(parseKimiQuota({}), []);
});

group('智谱额度解析');
// 真实形状（2026-10-31 实测）：Coding Plan 回的是 CREDIT_LIMIT；
// percentage 是「已用」，unit 3 = 5 小时、6 = 周。
const ZHIPU = { success: true, data: { level: 'pro', limits: [
  { type: 'CREDIT_LIMIT', unit: 3, number: 5, usage: 12000, currentValue: 1365, remaining: 10634, percentage: 38, nextResetTime: 1793445471898 },
  { type: 'CREDIT_LIMIT', unit: 6, number: 1, usage: 60000, currentValue: 5348, remaining: 54651, percentage: 53, nextResetTime: 1793945297975 },
] } };
check('percentage 是已用 → remainingPct 必须取反', () => {
  const t = parseZhipuQuota(ZHIPU);
  const five = t.find((x) => x.name === 'five_hour');
  assert.equal(five.remainingPct, 62); // 100 - 38
  assert.equal(t.find((x) => x.name === 'weekly_limit').remainingPct, 47); // 100 - 53
});
check('unit 缺失时按 nextResetTime 兜底，无 reset 的归 5 小时', () => {
  const t = parseZhipuQuota({ data: { limits: [
    { type: 'TOKENS_LIMIT', percentage: 25 },
    { type: 'TOKENS_LIMIT', percentage: 10, nextResetTime: '2026-11-04T00:00:00Z' },
  ] } });
  assert.equal(t.find((x) => x.name === 'five_hour').remainingPct, 75);
  assert.equal(t.find((x) => x.name === 'weekly_limit').remainingPct, 90);
});
check('老套餐只有一条 TOKENS_LIMIT → 只有 5 小时档', () => {
  const t = parseZhipuQuota({ data: { limits: [{ type: 'TOKENS_LIMIT', unit: 3, percentage: 2 }] } });
  assert.deepEqual(t.map((x) => x.name), ['five_hour']);
  assert.equal(t[0].remainingPct, 98);
});
check('CREDIT_LIMIT（线上真实形态）也能识别', () => {
  const t = parseZhipuQuota(ZHIPU);
  assert.equal(t.length, 2);
  assert.equal(t.find((x) => x.name === 'five_hour').remainingPct, 62);
});
check('TIME_LIMIT 等其他类型忽略', () => {
  assert.deepEqual(parseZhipuQuota({ data: { limits: [{ type: 'TIME_LIMIT', percentage: 7 }] } }), []);
});
check('type 大小写不敏感（tokens_limit / credit_limit）', () => {
  assert.equal(parseZhipuQuota({ data: { limits: [{ type: 'tokens_limit', unit: 3, percentage: 10 }] } }).length, 1);
  assert.equal(parseZhipuQuota({ data: { limits: [{ type: 'credit_limit', unit: 3, percentage: 10 }] } }).length, 1);
});
check('nextResetTime 是毫秒数字时转成 ISO', () => {
  const t = parseZhipuQuota(ZHIPU);
  assert.match(t.find((x) => x.name === 'five_hour').resetsAt, /^\d{4}-\d{2}-\d{2}T/);
});
check('percentage 缺失时用 currentValue/usage 兜底（不能算成满环）', () => {
  // 上游若把 percentage 改名/去掉，num(undefined)=0 → 100% 剩余 → 满环。
  // 满环在额度耗尽时是最危险的误导方向，所以必须有兜底。
  const t = parseZhipuQuota({ data: { limits: [
    { type: 'CREDIT_LIMIT', unit: 3, usage: 12000, currentValue: 9000, remaining: 3000 },
  ] } });
  assert.equal(t[0].remainingPct, 25); // 100 - 9000/12000*100
});
check('percentage 与 currentValue/usage 都没有时不产出该档（宁缺勿假）', () => {
  const t = parseZhipuQuota({ data: { limits: [{ type: 'CREDIT_LIMIT', unit: 3 }] } });
  assert.deepEqual(t, [], '不许编一个 100% 剩余出来');
});
check('percentage 超过 100 时 remainingPct 夹到 0', () => {
  assert.equal(parseZhipuQuota({ data: { limits: [{ type: 'TOKENS_LIMIT', unit: 3, percentage: 130 }] } })[0].remainingPct, 0);
});

group('认家数');
check('按 host 识别，不看路径', () => {
  assert.equal(detectQuotaKind({ baseUrl: 'https://api.kimi.com/coding/' }), 'kimi');
  assert.equal(detectQuotaKind({ baseUrl: 'https://api.kimi.com/anthropic' }), 'kimi');
  assert.equal(detectQuotaKind({ baseUrl: 'https://open.bigmodel.cn/api/anthropic' }), 'zhipu');
  assert.equal(detectQuotaKind({ baseUrl: 'https://api.z.ai/api/anthropic' }), 'zhipu');
});
check('认不出返回 null（cannbot / deepseek）', () => {
  assert.equal(detectQuotaKind({ baseUrl: 'https://cannbot.hicann.cn/gateway/compatible-mode' }), null);
  assert.equal(detectQuotaKind({ baseUrl: 'https://api.deepseek.com' }), null);
});
check('quota.kind 显式覆盖，none 表示不查', () => {
  assert.equal(detectQuotaKind({ baseUrl: 'https://example.com', quota: { kind: 'kimi' } }), 'kimi');
  assert.equal(detectQuotaKind({ baseUrl: 'https://api.kimi.com/coding', quota: { kind: 'none' } }), null);
});
check('大小写不敏感的 host 匹配', () => {
  assert.equal(detectQuotaKind({ baseUrl: 'https://API.KIMI.COM/coding' }), 'kimi');
});
check('脏 baseUrl 不抛错', () => {
  assert.equal(detectQuotaKind({ baseUrl: 'not a url' }), null);
  assert.equal(detectQuotaKind({}), null);
});

group('额度查询与降级');
const okFetch = (body) => async () => ({ ok: true, status: 200, json: async () => body });
const failFetch = (status) => async () => ({ ok: false, status, json: async () => ({}) });

await checkAsync('成功 → state=ok 且带 at', async () => {
  const q = await queryQuota(
    { id: 'k1', baseUrl: 'https://api.kimi.com/coding', auth: { type: 'static-token', token: 't' } },
    { now: () => 1000, fetchImpl: okFetch(KIMI) });
  assert.equal(q.state, 'ok');
  assert.equal(q.at, 1000);
  assert.equal(q.tiers.length, 2);
});
await checkAsync('请求头：Kimi 带 Bearer，智谱不带', async () => {
  const seen = [];
  const spy = (b) => async (url, init) => { seen.push(init.headers.authorization); return { ok: true, status: 200, json: async () => b }; };
  await queryQuota({ id: 'hk', baseUrl: 'https://api.kimi.com/coding', auth: { type: 'static-token', token: 'KEY' } }, { fetchImpl: spy(KIMI) });
  await queryQuota({ id: 'hz', baseUrl: 'https://open.bigmodel.cn/api/anthropic', auth: { type: 'static-token', token: 'KEY' } }, { fetchImpl: spy(ZHIPU) });
  assert.equal(seen[0], 'Bearer KEY');
  assert.equal(seen[1], 'KEY');
});
await checkAsync('额度 URL = provider 的 origin + 该家固定路径', async () => {
  const urls = [];
  const spy = (b) => async (url) => { urls.push(url); return { ok: true, status: 200, json: async () => b }; };
  await queryQuota({ id: 'uk', baseUrl: 'https://api.kimi.com/coding/', auth: { type: 'static-token', token: 't' } }, { fetchImpl: spy(KIMI) });
  await queryQuota({ id: 'uz', baseUrl: 'https://api.z.ai/api/anthropic', auth: { type: 'static-token', token: 't' } }, { fetchImpl: spy(ZHIPU) });
  await queryQuota({ id: 'uc', baseUrl: 'https://open.bigmodel.cn/api/anthropic', auth: { type: 'static-token', token: 't' } }, { fetchImpl: spy(ZHIPU) });
  assert.equal(urls[0], 'https://api.kimi.com/coding/v1/usages');
  assert.equal(urls[1], 'https://api.z.ai/api/monitor/usage/quota/limit');
  assert.equal(urls[2], 'https://open.bigmodel.cn/api/monitor/usage/quota/limit');
});
await checkAsync('baseUrl 指向 mock 端口时额度也打到 mock（端到端可用）', async () => {
  const urls = [];
  const spy = (b) => async (url) => { urls.push(url); return { ok: true, status: 200, json: async () => b }; };
  await queryQuota({ id: 'um', baseUrl: 'http://127.0.0.1:6291/zhipu-quota', quota: { kind: 'zhipu' }, auth: { type: 'static-token', token: 't' } }, { fetchImpl: spy(ZHIPU) });
  assert.equal(urls[0], 'http://127.0.0.1:6291/api/monitor/usage/quota/limit');
});
await checkAsync('401 → state=error 且文案是凭证问题，不是「用尽」', async () => {
  const q = await queryQuota({ id: 'e401', baseUrl: 'https://api.kimi.com/coding', auth: { type: 'static-token', token: 't' } }, { fetchImpl: failFetch(401) });
  assert.equal(q.state, 'error');
  assert.match(q.error, /凭证|401/);
  assert.doesNotMatch(q.error, /用尽/);
});
await checkAsync('智谱「未开通套餐」业务错误 → error，不是 0%', async () => {
  const q = await queryQuota({ id: 'noplan', baseUrl: 'https://open.bigmodel.cn/api/anthropic', auth: { type: 'static-token', token: 't' } },
    { fetchImpl: okFetch({ code: 500, success: false, msg: '当前用户不存在coding plan' }) });
  assert.equal(q.state, 'error');
  assert.match(q.error, /套餐/);
});
await checkAsync('认出但未识别的家数 → state=none 且不发请求', async () => {
  let called = 0;
  const q = await queryQuota({ id: 'none1', baseUrl: 'https://cannbot.hicann.cn/x', auth: { type: 'static-token', token: 't' } },
    { fetchImpl: async () => { called++; return {}; } });
  assert.equal(q.state, 'none');
  assert.equal(called, 0);
});
await checkAsync('缓存：60 秒内不重复打上游', async () => {
  let calls = 0;
  const spy = (b) => async () => { calls++; return { ok: true, status: 200, json: async () => b }; };
  const p = { id: 'c1', baseUrl: 'https://api.kimi.com/coding', auth: { type: 'static-token', token: 't' } };
  await queryQuota(p, { now: () => 5000, fetchImpl: spy(KIMI) });
  await queryQuota(p, { now: () => 5500, fetchImpl: spy(KIMI) });
  assert.equal(calls, 1, '第二次应命中缓存');
});
await checkAsync('同 id 换了账号/baseUrl 时不吃旧缓存（别家的环不能冒充这一家的）', async () => {
  const { _resetQuotaCache } = await import('../lib/quota.mjs');
  _resetQuotaCache();
  let calls = 0;
  const spy = (body) => async () => { calls++; return { ok: true, status: 200, json: async () => body }; };
  await queryQuota({ id: 'same-id', baseUrl: 'https://api.kimi.com/coding', quota: { kind: 'kimi' },
    auth: { type: 'static-token', token: 't' } }, { now: () => 1000, fetchImpl: spy(KIMI) });
  // 用户删了账号 A、用同一个 id 建了 B（换到另一个 origin，额度完全不同）
  const other = { limits: [{ window: { duration: 300, timeUnit: 'TIME_UNIT_MINUTE' },
    detail: { limit: '100', remaining: '5' } }] };
  const q = await queryQuota({ id: 'same-id', baseUrl: 'https://api.kimi.ai/coding', quota: { kind: 'kimi' },
    auth: { type: 'static-token', token: 't' } }, { now: () => 1500, fetchImpl: spy(other) });
  assert.equal(calls, 2, '换 baseUrl 必须重新查，不能命中旧缓存');
  assert.equal(q.tiers[0].remainingPct, 5, `必须是新账号的数据，实际 ${q.tiers[0].remainingPct}`);
});

await checkAsync('失败但未过期 → stale，仍返回上次的环', async () => {
  const p = { id: 's1', baseUrl: 'https://api.kimi.com/coding', auth: { type: 'static-token', token: 't' } };
  await queryQuota(p, { now: () => 10_000, fetchImpl: okFetch(KIMI) });
  const q = await queryQuota(p, { now: () => 70_000, fetchImpl: failFetch(500), force: true });
  assert.equal(q.state, 'stale');
  assert.equal(q.at, 10_000);
  assert.equal(q.tiers.length, 2, 'stale 时环照旧');
  assert.ok(q.error);
});
await checkAsync('baseUrl 解析不了时降级成 error，不抛异常（脏配置不能拖垮首屏）', async () => {
  let q;
  try {
    q = await queryQuota({ id: 'dtdz', baseUrl: 'https://%zz', quota: { kind: 'kimi' },
      auth: { type: 'static-token', token: 't' } }, { now: () => 1, fetchImpl: async () => { throw new Error('不该发请求'); } });
  } catch (e) {
    assert.fail(`不应抛异常，实际抛出 ${e.constructor.name}: ${e.message}`);
  }
  assert.equal(q.state, 'error');
  assert.match(q.error, /baseUrl|解析/);
  assert.deepEqual(q.tiers, []);
});

await checkAsync('失败且超过 15 分钟 → error，环清空', async () => {
  const p = { id: 'x1', baseUrl: 'https://api.kimi.com/coding', auth: { type: 'static-token', token: 't' } };
  await queryQuota(p, { now: () => 0, fetchImpl: okFetch(KIMI) });
  const q = await queryQuota(p, { now: () => 16 * 60_000, fetchImpl: failFetch(500), force: true });
  assert.equal(q.state, 'error');
  assert.deepEqual(q.tiers, []);
});

group('花费聚合');
const { providerSpend, providerTokens } = await import('../lib/stats.mjs');
const { capTiers } = await import('../lib/quota.mjs');
const { validateRawConfig } = await import('../lib/config.mjs');

check('providerSpend 从快照已合并视图求和（今日 + 近 30 天）', () => {
  // statsSnapshot 的 models[] 已按 pid:model 展平；days[] 每天各带一份 models
  const snap = {
    models: [
      { provider: 'zcode', model: 'm', cost: 1.5 },
      { provider: 'zcode', model: 'n', cost: 0.5 },
      { provider: 'kimi', model: 'm', cost: 2 },
    ],
    days: [
      { date: '2026-10-30', models: { 'zcode:x': { cost: 0.25 } } },
      { date: '2026-10-31', models: { 'zcode:m': { cost: 1.5 }, 'zcode:n': { cost: 0.5 }, 'kimi:m': { cost: 2 } } },
    ],
  };
  assert.deepEqual(providerSpend('zcode', snap, '2026-10-31'), { today: 2, days30: 2.25 });
  assert.deepEqual(providerSpend('kimi', snap, '2026-10-31'), { today: 2, days30: 2 });
  assert.deepEqual(providerSpend('nobody', snap, '2026-10-31'), { today: 0, days30: 0 });
});
check('今日必是近 30 天的一部分（同源，不能一个走本机一个走 sync）', () => {
  // sync 文件缺今天时，statsSnapshot 的顶层 models 会回落本机，但 days[] 仍只有 sync——
  // 若 providerSpend 的 today 取顶层、days30 取 days[]，就会出现今日 > 近 30 天。
  const snap = { models: [{ provider: 'p', cost: 9 }], days: [{ date: '2026-10-30', models: { 'p:x': { cost: 1 } } }] };
  const r = providerSpend('p', snap, '2026-10-31');
  assert.ok(r.today <= r.days30, `今日 ${r.today} 不应超过近 30 天 ${r.days30}`);
  assert.deepEqual(r, { today: 0, days30: 1 });
});
check('providerSpend 保留两位小数（分）', () => {
  const snap = { models: [], days: [{ date: '2026-10-31', models: { 'p:a': { cost: 0.1 }, 'p:b': { cost: 0.2 } } }] };
  assert.equal(providerSpend('p', snap, '2026-10-31').today, 0.3);
});

group('本机记账额度（cap）：没有查询接口的家数用自己统计的已用量画环');
// CANNWork 只在上限接口里给 dailyQuota/monthlyQuota（2026-10-31 实测
// /cannbot/api/ai-keys/vk/my 返回 dailyQuota=1e8、monthlyQuota=2e9），**没有已用值**，
// 站点也没有用量接口（7 个候选路径全 403）。所以已用只能取网关自己的记账。

check('cap 口径＝全量输入 + 输出（缓存读已含在 tin 里，不再扣）', () => {
  // cannbot 是 openai 协议，tin = prompt_tokens，**本身就包含缓存读**（cread 是另记的
  // 拆项，不是 tin 之外的增量）。所以直接 tin + tout 即可，再扣 cread 就少算了。
  const snap = { models: [], days: [
    { date: '2026-10-30', models: { 'cannbot:m': { tin: 100, tout: 10, cread: 80 } } },
    { date: '2026-10-31', models: { 'cannbot:m': { tin: 50, tout: 5, cread: 40 } } },
  ] };
  // 10-30：100+10 = 110；10-31：50+5 = 55
  assert.deepEqual(providerTokens('cannbot', snap, '2026-10-31'), { today: 55, month: 165 });
});

check('cap：cread 是拆项不是增量，记不记都不影响结果', () => {
  const withC = { models: [], days: [{ date: '2026-10-31', models: { 'p:a': { tin: 10, tout: 1, cread: 9 } } }] };
  const noC = { models: [], days: [{ date: '2026-10-31', models: { 'p:a': { tin: 10, tout: 1 } } }] };
  assert.deepEqual(providerTokens('p', withC, '2026-10-31'), providerTokens('p', noC, '2026-10-31'));
  assert.deepEqual(providerTokens('p', noC, '2026-10-31'), { today: 11, month: 11 });
});

check('cap：month 是自然月，不是滚动 30 天（跨月的旧日期不计）', () => {
  // 月度上限是「本月用了多少」，把上个月的用量算进来会让月初的环凭空少一截。
  const snap = { models: [], days: [
    { date: '2026-09-29', models: { 'p:a': { tin: 500, tout: 0 } } },
    { date: '2026-10-01', models: { 'p:a': { tin: 100, tout: 0 } } },
    { date: '2026-10-31', models: { 'p:a': { tin: 25, tout: 5 } } },
    // 未来日期（sync 时钟偏差）同样不能进本月
    { date: '2026-11-02', models: { 'p:a': { tin: 999, tout: 0 } } },
  ] };
  assert.deepEqual(providerTokens('p', snap, '2026-10-31'), { today: 30, month: 130 });
});

check('cap：cread 缺失/负数不留残余', () => {
  const snap = { models: [], days: [{ date: '2026-10-31', models: { 'p:a': { tin: 10, tout: 1 } } }] };
  assert.deepEqual(providerTokens('p', snap, '2026-10-31'), { today: 11, month: 11 });
});

check('cap：区分 provider（前缀不能误伤）', () => {
  // 'cann' 不是 'cannbot' 的前缀匹配对象——必须按 pid 精确比对
  const snap = { models: [], days: [
    { date: '2026-10-31', models: { 'cann:x': { tin: 1, tout: 0 }, 'cannbot:y': { tin: 2, tout: 0 } } },
  ] };
  assert.equal(providerTokens('cann', snap, '2026-10-31').today, 1);
  assert.equal(providerTokens('cannbot', snap, '2026-10-31').today, 2);
});

check('cap：没有上限就不编上限（quotas 为空 → 不上环）', () => {
  assert.equal(capTiers(null, { today: 10, month: 20 }), null);
  assert.equal(capTiers({}, { today: 10, month: 20 }), null);
});

check('cap：日/月分别出环，正常用量下按剩余百分比', () => {
  const t = capTiers({ dailyQuota: 100, monthlyQuota: 1000 }, { today: 40, month: 250 });
  assert.deepEqual(t.map((x) => [x.name, x.remainingPct]), [['daily', 60], ['monthly', 75]]);
});

check('cap：已用超上限 → over 标记 + usedPct 保留真实倍数（上限能超）', () => {
  // 这个限额是软上限，超了是正常事。remainingPct 钳在 0（不能是负数），
  // 但 usedPct 不钳——否则「超了多少」这个信息就丢了。
  const t = capTiers({ dailyQuota: 100, monthlyQuota: 1000 }, { today: 250, month: 2500 });
  assert.deepEqual(t.map((x) => [x.name, x.remainingPct, x.over, x.usedPct]),
    [['daily', 0, true, 250], ['monthly', 0, true, 250]]);
});

check('cap：未超时 over=false，usedPct 与 remainingPct 互补', () => {
  const t = capTiers({ dailyQuota: 100 }, { today: 2500 && 30, month: 0 });
  assert.equal(t[0].over, false);
  assert.equal(t[0].usedPct, 30);
  assert.equal(t[0].remainingPct, 70);
});

check('cap：恰好用满（used == limit）算 over', () => {
  const t = capTiers({ dailyQuota: 100 }, { today: 100, month: 0 });
  assert.equal(t[0].over, true);
  assert.equal(t[0].usedPct, 100);
});

check('cap：只给了月上限就只出月环', () => {
  const t = capTiers({ monthlyQuota: 1000 }, { today: 10, month: 250 });
  assert.deepEqual(t.map((x) => [x.name, x.remainingPct]), [['monthly', 75]]);
});

check('cap：上限非数字/<=0 视为没配（避免除零与假环）', () => {
  assert.equal(capTiers({ dailyQuota: 0, monthlyQuota: 'x' }, { today: 1, month: 1 }), null);
});

group('CANNWork：上限来自 VK 接口，已用来自本机记账');
// cannbot 的额度与 Kimi/智谱不同源：上限在 /cannbot/api/ai-keys/vk/my（JWT 鉴权，
// 不是 x-api-vkey），已用站点不给，只能用网关自己的账本。

check('认家数：cannwork-jwt-vk 的 provider 是 cap 型', () => {
  assert.equal(detectQuotaKind({ id: 'c', baseUrl: 'https://cannbot.hicann.cn/gateway/compatible-mode',
    auth: { type: 'cannwork-jwt-vk' } }), 'cannwork');
});
check('认家数：显式 quota.kind=none 仍然压过 auth.type（用户想关就能关）', () => {
  assert.equal(detectQuotaKind({ id: 'c', baseUrl: 'https://x.dev',
    auth: { type: 'cannwork-jwt-vk' }, quota: { kind: 'none' } }), null);
});

await checkAsync('cap 型：查上限成功 → ok，tiers 是日/月两环', async () => {
  _resetQuotaCache();
  const p = { id: 'cannbot', baseUrl: 'https://cannbot.hicann.cn/gateway/compatible-mode',
    auth: { type: 'cannwork-jwt-vk' } };
  const q = await queryQuota(p, {
    now: () => 0,
    capsOf: async () => ({ dailyQuota: 100, monthlyQuota: 1000 }),
    usedOf: () => ({ today: 40, month: 250 }),
  });
  assert.equal(q.state, 'ok');
  assert.deepEqual(q.tiers.map((t) => [t.name, t.remainingPct]), [['daily', 60], ['monthly', 75]]);
});

await checkAsync('cap 型：没有上限 → state:none（不编一个环出来）', async () => {
  _resetQuotaCache();
  const p = { id: 'cannbot', baseUrl: 'https://cannbot.hicann.cn/gateway/compatible-mode',
    auth: { type: 'cannwork-jwt-vk' } };
  const q = await queryQuota(p, { now: () => 0, capsOf: async () => null, usedOf: () => ({ today: 1, month: 2 }) });
  assert.equal(q.state, 'none');
  assert.deepEqual(q.tiers, []);
});

await checkAsync('cap 型：上限接口挂了 → error（不拿已用猜上限）', async () => {
  _resetQuotaCache();
  const p = { id: 'cannbot', baseUrl: 'https://cannbot.hicann.cn/gateway/compatible-mode',
    auth: { type: 'cannwork-jwt-vk' } };
  const q = await queryQuota(p, {
    now: () => 0,
    capsOf: async () => { throw new Error('JWT 过期'); },
    usedOf: () => ({ today: 1, month: 2 }),
  });
  assert.equal(q.state, 'error');
  assert.match(q.error, /JWT/);
});

await checkAsync('cap 型：已用越多剩余越少（方向不能反）', async () => {
  _resetQuotaCache();
  const mk = async (used) => {
    _resetQuotaCache();
    const p = { id: 'cannbot', baseUrl: 'https://cannbot.hicann.cn/x', auth: { type: 'cannwork-jwt-vk' } };
    return queryQuota(p, { now: () => 0, capsOf: async () => ({ dailyQuota: 100 }), usedOf: () => used });
  };
  const light = await mk({ today: 10, month: 0 });
  const heavy = await mk({ today: 90, month: 0 });
  assert.ok(light.tiers[0].remainingPct > heavy.tiers[0].remainingPct,
    `用了 10 的环（${light.tiers[0].remainingPct}%）应高于用了 90 的（${heavy.tiers[0].remainingPct}%）`);
});

group('配置：quota 白名单');
check('normalizeProvider 保留 quota.kind', () => {
  const cfg = validateRawConfig({ providers: [
    { id: 'k', name: 'K', baseUrl: 'https://api.kimi.com/coding', protocol: 'anthropic',
      auth: { type: 'static-token', token: 't' }, models: { source: 'static', list: [] }, quota: { kind: 'kimi' } },
  ] });
  assert.equal(cfg.providers[0].quota.kind, 'kimi');
});
check('非法 quota.kind 丢弃（不阻塞配置加载）', () => {
  const cfg = validateRawConfig({ providers: [
    { id: 'k', name: 'K', baseUrl: 'https://x.dev', protocol: 'openai',
      auth: { type: 'static-token', token: 't' }, models: { source: 'static', list: [] }, quota: { kind: 'bogus' } },
  ] });
  assert.equal(cfg.providers[0].quota, undefined);
});

group('首屏响应组装');
const { buildHome, runningMs, usageToday } = await import('../lib/home.mjs');
const noSpend = () => ({ today: 0, days30: 0 });
const noQuota = () => ({ state: 'none', at: null, error: null, tiers: [] });

await checkAsync('待办：counts.open = in_progress + pending', async () => {
  const h = await buildHome({ todos: [
    { id: '1', title: 'A', status: 'in_progress', urgency: 'normal', spans: [] },
    { id: '2', title: 'B', status: 'pending', urgency: 'normal' },
    { id: '3', title: 'C', status: 'pending', urgency: 'urgent' },
  ], now: 1000, providers: [], spend: noSpend, quota: noQuota });
  assert.equal(h.todos.counts.open, 3);
  assert.equal(h.todos.counts.in_progress, 1);
  assert.equal(h.todos.counts.pending, 2);
});
await checkAsync('usage 节：usageToday 口径，注入的 stats 同源不重查', async () => {
  const stats = {
    today: { req: 12, tin: 300, tout: 45, cost: 0.5 },
    hours: Array.from({ length: 24 }, (_, i) => ({ req: i })),
    models: [{ model: 'glm', req: 10 }, { model: 'kimi', req: 2 }],
  };
  const h = await buildHome({ todos: [], now: 1000, providers: [], spend: noSpend, quota: noQuota, snapshot: stats });
  assert.equal(h.usage.requests, 12);
  assert.equal(h.usage.tokens, 345);
  assert.equal(h.usage.costUsd, 0.5);
  assert.equal(h.usage.hours.length, 24);
  assert.deepEqual(h.usage.topModels.map((m) => m.model), ['glm', 'kimi']);
});
await checkAsync('usage 节：没有统计时给全零形状（空卡比缺卡诚实）', async () => {
  const h = await buildHome({ todos: [], now: 1000, providers: [], spend: noSpend, quota: noQuota, snapshot: {} });
  assert.equal(h.usage.requests, 0);
  assert.deepEqual(h.usage.hours, Array.from({ length: 24 }, () => 0));
  assert.deepEqual(h.usage.topModels, []);
});
await checkAsync('排序：进行中 → 待办（紧急在前）', async () => {
  const h = await buildHome({ todos: [
    { id: 'p2', title: '普通', status: 'pending', urgency: 'normal', created_at: 1 },
    { id: 'p1', title: '紧急', status: 'pending', urgency: 'urgent', created_at: 2 },
    { id: 'ip', title: '进行中', status: 'in_progress', urgency: 'normal', spans: [] },
  ], now: 1000, providers: [], spend: noSpend, quota: noQuota });
  assert.deepEqual(h.todos.items.map((x) => x.id), ['ip', 'p1', 'p2']);
});
await checkAsync('完成组只收今天完成的（昨天的不出现）', async () => {
  const now = new Date('2026-10-31T12:00:00').getTime();
  const todayDone = new Date('2026-10-31T09:00:00').getTime();
  const ydayDone = new Date('2026-10-30T09:00:00').getTime();
  const h = await buildHome({ todos: [
    { id: 'a', title: '今天完成', status: 'done', completed_at: todayDone, urgency: 'normal' },
    { id: 'b', title: '昨天完成', status: 'done', completed_at: ydayDone, urgency: 'normal' },
  ], now, providers: [], spend: noSpend, quota: noQuota });
  assert.ok(h.todos.items.some((x) => x.id === 'a'));
  assert.ok(!h.todos.items.some((x) => x.id === 'b'));
});
await checkAsync('空待办不产生 NaN / 空标题', async () => {
  const h = await buildHome({ todos: [], now: 1000, providers: [], spend: noSpend, quota: noQuota });
  assert.equal(h.todos.counts.open, 0);
  assert.deepEqual(h.todos.items, []);
});
await checkAsync('截断：待办前 8 条，hidden 记超出数', async () => {
  const todos = Array.from({ length: 12 }, (_, i) => ({ id: `t${i}`, title: `T${i}`, status: 'pending', urgency: 'normal', created_at: 100 - i }));
  const h = await buildHome({ todos, now: 1000, providers: [], spend: noSpend, quota: noQuota });
  assert.equal(h.todos.items.filter((x) => x.status === 'pending').length, 8);
  assert.equal(h.todos.hidden, 4);
});
await checkAsync('订阅卡片严格按 config.providers 出（deepseek 这类无配置的不出现）', async () => {
  const h = await buildHome({ todos: [], now: 1000,
    providers: [{ id: 'kimi', name: 'Kimi', baseUrl: 'https://api.kimi.com/coding' }],
    spend: (pid) => (pid === 'deepseek' ? { today: 9, days30: 9 } : { today: 1, days30: 2 }),
    quota: noQuota });
  assert.deepEqual(h.providers.map((p) => p.id), ['kimi']);
  assert.deepEqual(h.providers[0].spend, { today: 1, days30: 2 });
});
await checkAsync('额度查询失败不影响花费数字', async () => {
  const h = await buildHome({ todos: [], now: 1000,
    providers: [{ id: 'kimi', name: 'Kimi', baseUrl: 'https://api.kimi.com/coding' }],
    spend: () => ({ today: 1.5, days30: 9 }),
    quota: () => ({ state: 'error', at: null, error: 'HTTP 401', tiers: [] }) });
  assert.deepEqual(h.providers[0].spend, { today: 1.5, days30: 9 });
  assert.equal(h.providers[0].quota.state, 'error');
});
await checkAsync('额度查询抛异常时整体不失败（降级成 error）', async () => {
  const h = await buildHome({ todos: [], now: 1000,
    providers: [{ id: 'kimi', name: 'Kimi', baseUrl: 'https://api.kimi.com/coding' }],
    spend: noSpend,
    quota: () => { throw new Error('boom'); } });
  assert.equal(h.providers.length, 1);
  assert.equal(h.providers[0].quota.state, 'error');
});
await checkAsync('停用的 provider 不出卡片', async () => {
  const h = await buildHome({ todos: [], now: 1000,
    providers: [
      { id: 'on', name: 'On', baseUrl: 'https://x.dev', enabled: true },
      { id: 'off', name: 'Off', baseUrl: 'https://y.dev', enabled: false },
    ], spend: noSpend, quota: noQuota });
  assert.deepEqual(h.providers.map((p) => p.id), ['on']);
});
await checkAsync('URL 解析失败的脏配置不拖垮整页', async () => {
  const h = await buildHome({ todos: [], now: 1000,
    providers: [{ id: 'bad', name: 'Bad', baseUrl: 'not a url' }], spend: noSpend, quota: noQuota });
  assert.equal(h.providers.length, 1);
});
await checkAsync('进行中但无段的待办：runningMs 为 0 但仍按 in_progress 归类', async () => {
  const h = await buildHome({ todos: [
    { id: 'nos', title: '无段进行中', status: 'in_progress', urgency: 'someday', spans: [] },
  ], now: 1000, providers: [], spend: noSpend, quota: noQuota });
  assert.equal(h.todos.items[0].status, 'in_progress');
  assert.equal(h.todos.items[0].runningMs, 0);
  assert.equal(h.todos.counts.in_progress, 1);
  assert.equal(h.todos.counts.open, 1);
});

await checkAsync('runningMs 透传给前端（进行中待办带时长）', async () => {
  const h = await buildHome({ todos: [
    { id: 'r', title: '跑着', status: 'in_progress', urgency: 'normal',
      spans: [{ id: 's', start: 1000, end: null }] },
  ], now: 61_000, providers: [], spend: noSpend, quota: noQuota });
  assert.equal(h.todos.items[0].runningMs, 60_000);
});

check('runningMs：闭合段相加、未闭合段算到 now、坏段与无段跳过', () => {
  assert.equal(runningMs({ spans: [{ start: 1000, end: 3000 }, { start: 5000, end: 5500 }] }, 9999), 2500);
  assert.equal(runningMs({ spans: [{ start: 1000, end: null }] }, 4000), 3000);
  assert.equal(runningMs({ spans: [{ start: 0, end: 10 }, { start: 5, end: 1 }, null] }, 100), 0);
  assert.equal(runningMs({}, 100), 0);
  assert.equal(runningMs(null, 100), 0);
});

check('usageToday：Top 3 模型按请求数占份额，费用四位小数', () => {
  const u = usageToday({
    today: { req: 10, tin: 100, tout: 50, cost: 1.23456 },
    hours: Array.from({ length: 24 }, (_, i) => ({ req: i })),
    models: [{ model: 'a', req: 6 }, { model: 'b', req: 3 }, { model: 'c', req: 1 }, { model: 'd', req: 0 }],
  });
  assert.deepEqual(u.topModels.map((m) => m.model), ['a', 'b', 'c']);
  assert.deepEqual(u.topModels.map((m) => m.share), [0.6, 0.3, 0.1]);
  assert.equal(u.costUsd, 1.2346);
});

console.log(`\n结果: ${passed} 通过${failures.length ? `, ${failures.length} 失败 — ${failures.join(' / ')}` : ', 0 失败'}`);
process.exit(failures.length ? 1 : 0);
