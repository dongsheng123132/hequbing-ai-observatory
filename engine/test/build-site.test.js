import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { autoFindSamples, buildSite } from '../src/build-site.js';
import { buildLeaderboard } from '../src/index.js';
import { renderLeaderboardHtml } from '../src/render.js';

/**
 * 这个函数被修过两次、两次都静默出错，所以测试必须钉死业务优先级：
 *   真实数据 > 合成数据；同类里取样本量最大的。
 */

function makeRoot() {
  const root = mkdtempSync(join(tmpdir(), 'ari-site-'));
  mkdirSync(join(root, 'data', 'samples'), { recursive: true });
  return root;
}

test('船舶行业使用真实候选和冻结题库，筹备页不展示名次', () => {
  const out = makeRoot();
  try {
    const configPath = fileURLToPath(new URL('../../site/site.config.json', import.meta.url));
    buildSite({ configPath, outDir: out, only: 'marine-repair' });
    const data = JSON.parse(readFileSync(join(out, 'data/2026-10/marine-repair.json'), 'utf8'));
    assert.equal(data.status, 'planned');
    assert.equal(data.reportable, false);
    assert.equal(data.sampleCount, null);
    assert.deepEqual(data.rows, []);
    assert.equal(data.prompts.filter(p => p.purpose === 'ranking').length, 6);
    assert.equal(data.prompts.filter(p => p.purpose === 'behavior').length, 2);
    assert.ok(data.candidateReview.entities.length > 1);
    assert.equal(data.candidateReview.entities[0].id, 'grand-ocean-marine');
    const html = readFileSync(join(out, '2026-10/marine-repair.html'), 'utf8');
    assert.match(html, /用户师兄企业/);
    assert.match(html, /待采样，尚未发布名次/);
    assert.match(html, /船厂/);
    assert.doesNotMatch(html, /第 1 名|排名表/);
  } finally {
    assert.ok(out.startsWith(join(tmpdir(), 'ari-site-')));
    rmSync(out, { recursive: true, force: true });
  }
});

function write(root, name, rows) {
  const lines = rows.map((r) => JSON.stringify(r)).join('\n') + '\n';
  writeFileSync(join(root, 'data', 'samples', name), lines, 'utf8');
}

const real = (i) => ({ sampleId: `r${i}`, raw: 'ok', engine: 'e1' });
const synth = (i) => ({ sampleId: `s${i}`, raw: 'ok', engine: 'e1', synthetic: true });

test('每期结果链接到同一期数据和统一导航；演示、并列与小样本限制不因换模板丢失', () => {
  const root = makeRoot();
  try {
    mkdirSync(join(root, 'site'));
    const consortium = { id:'x',title:'模板验收行业',synthetic:true,groupBy:'type',bootstrap:{iterations:40,seed:7},
      entities:[{id:'a',name:'测试甲公司',type:'制造'},{id:'b',name:'测试乙公司',type:'制造'}],
      prompts:[{id:'q1',purpose:'ranking',text:'<script>选哪家？</script>'}] };
    const samples = Array.from({length:24}, (_,i) => ({sampleId:`test-${i}`,promptId:'q1',engine:`e${i%2}`,model:`model${i%2}`,region:'unknown',timestamp:'2026-10-08T00:00:00Z',synthetic:true,raw:i%2 ? '1. 测试甲公司' : '1. 测试乙公司'}));
    write(root,'x.demo.samples.jsonl',samples);
    writeFileSync(join(root,'consortium.json'),JSON.stringify(consortium));
    const config = {siteName:'品牌 AI 认知榜',brand:'贺去病',issue:'2026-10',boards:[{consortium:'consortium.json'}]};
    const configPath = join(root,'site','site.config.json');
    writeFileSync(configPath,JSON.stringify(config));
    buildSite({configPath,outDir:'out'});
    const firstIndex = JSON.parse(readFileSync(join(root,'out','data','index.json'),'utf8'));
    const entry = firstIndex.datasets[0];
    assert.equal(entry.issue,'2026-10');
    assert.equal(entry.pageUrl,'2026-10/x.html');
    assert.equal(entry.url,'data/2026-10/x.json');
    const firstPage = readFileSync(join(root,'out',entry.pageUrl),'utf8');
    assert.match(firstPage,/href="\.\.\/data\/2026-10\/x.json"/);
    assert.match(firstPage,/href="\.\.\/methodology.html"/);
    assert.match(firstPage,/class="masthead"/);
    assert.match(firstPage,/class="site-footer"/);
    assert.match(firstPage,/演示数据警告/);
    assert.match(firstPage,/class="rank banded">1–2/);
    assert.match(firstPage,/&lt;script&gt;选哪家/);
    assert.doesNotMatch(firstPage,/<script>/);
    const published = JSON.parse(readFileSync(join(root,'out',entry.url),'utf8'));
    assert.equal(published.issue,'2026-10');
    const thin = renderLeaderboardHtml(buildLeaderboard({consortium,samples:samples.slice(0,3)}));
    assert.match(thin,/样本量不足，暂不展示排名/);
    assert.doesNotMatch(thin,/class="rank(?: banded)?"/);
    assert.doesNotMatch(thin,/<td[^>]*>#\d/);
    config.issue='2026-11';
    writeFileSync(configPath,JSON.stringify(config));
    buildSite({configPath,outDir:'out'});
    const secondPage=readFileSync(join(root,'out','2026-11','x.html'),'utf8');
    assert.match(secondPage,/研究期号 2026-11/);
    assert.match(secondPage,/href="\.\.\/data\/2026-11\/x.json"/);
    assert.equal(secondPage.match(/<style>([\s\S]*?)<\/style>/)[1],firstPage.match(/<style>([\s\S]*?)<\/style>/)[1]);
    assert.equal(readFileSync(join(root,'out',entry.pageUrl),'utf8'),firstPage);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('真实数据优先于合成数据，即使合成数据条数更多', () => {
  const root = makeRoot();
  try {
    // 这正是实际踩到的坑：150 条合成样本压过了 42 条真实样本
    write(root, 'x.real.jsonl', Array.from({ length: 42 }, (_, i) => real(i)));
    write(root, 'x.demo.samples.jsonl', Array.from({ length: 150 }, (_, i) => synth(i)));
    const picked = autoFindSamples(root, 'x');
    assert.equal(picked.rel, 'data/samples/x.real.jsonl');
    assert.equal(picked.synthetic, false);
    assert.equal(picked.n, 42);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('同类数据里取样本量最大的（避免小文件顶掉大文件）', () => {
  const root = makeRoot();
  try {
    // 实际踩到的坑：补采新建的 2 条 all.jsonl 顶掉了 20 条 real.jsonl
    write(root, 'x.all.jsonl', Array.from({ length: 2 }, (_, i) => real(i)));
    write(root, 'x.real.jsonl', Array.from({ length: 20 }, (_, i) => real(i)));
    const picked = autoFindSamples(root, 'x');
    assert.equal(picked.rel, 'data/samples/x.real.jsonl');
    assert.equal(picked.n, 20);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('没有真实数据时才用合成数据', () => {
  const root = makeRoot();
  try {
    write(root, 'x.demo.samples.jsonl', Array.from({ length: 10 }, (_, i) => synth(i)));
    const picked = autoFindSamples(root, 'x');
    assert.equal(picked.rel, 'data/samples/x.demo.samples.jsonl');
    assert.equal(picked.synthetic, true);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('一个都没有时明确报错，而不是静默返回空', () => {
  const root = makeRoot();
  try {
    assert.throws(() => autoFindSamples(root, 'nope'), /找不到 nope 的样本文件/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('空文件被跳过（不选一个 0 条的文件）', () => {
  const root = makeRoot();
  try {
    writeFileSync(join(root, 'data', 'samples', 'x.all.jsonl'), '\n\n', 'utf8');
    write(root, 'x.real.jsonl', Array.from({ length: 3 }, (_, i) => real(i)));
    const picked = autoFindSamples(root, 'x');
    assert.equal(picked.rel, 'data/samples/x.real.jsonl');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('采样中首期不读取历史样本、不排种子企业，网页和 JSON 同步声明未知', () => {
  const root = makeRoot();
  try {
    mkdirSync(join(root, 'site'));
    write(root, 'x.all.jsonl', Array.from({length:30}, (_,i) => ({...real(i), raw:'1. 种子企业'})));
    writeFileSync(join(root, 'catalog.json'), JSON.stringify({industries:[{id:'x',market:'测试行业',entities:[{id:'seed',name:'种子企业'}],prompts:[{id:'q1',purpose:'ranking',text:'<script>测试问题</script>'}]}]}));
    const config = {siteName:'测试认知榜',catalog:'catalog.json',issue:'2026-10',boards:[{industryId:'x',title:'测试行业',status:'collecting',pendingReason:'测试未就绪'}]};
    const configPath = join(root, 'site', 'site.config.json');
    writeFileSync(configPath, JSON.stringify(config));
    const result = buildSite({configPath, outDir:'out'});
    assert.equal(result.boards,1);
    const index = JSON.parse(readFileSync(join(root,'out','data','index.json'),'utf8'));
    const published = JSON.parse(readFileSync(join(root,'out',index.datasets[0].url),'utf8'));
    assert.equal(published.status,'collecting');
    assert.equal(published.reportable,false);
    assert.equal(published.sampleCount,null);
    assert.equal(published.entityCount,null);
    assert.deepEqual(published.rows,[]);
    assert.equal(index.datasets[0].status,published.status);
    const page = readFileSync(join(root,'out',index.datasets[0].pageUrl),'utf8');
    assert.match(page,/首期采样中/);
    assert.ok(!page.includes('种子企业'));
    assert.ok(!page.includes('<script>'));
    const cohort = {issue:'2026-10',evidenceBoundary:'仅官网自述',industries:[{id:'x',scope:'同类业务待核对',entities:[{
      id:'seed',name:'种子企业',affiliation:'发起人关联企业',sources:[{url:'javascript:alert(1)',supports:'恶意链接'},{url:'https://example.com/',supports:'官网来源'}],pending:['主体核验']
    }]}]};
    config.cohort='cohort.json';
    writeFileSync(join(root,'cohort.json'),JSON.stringify(cohort));
    writeFileSync(configPath,JSON.stringify(config));
    buildSite({configPath,outDir:'with-candidates'});
    const candidateJson=JSON.parse(readFileSync(join(root,'with-candidates',index.datasets[0].url),'utf8'));
    const candidateHtml=readFileSync(join(root,'with-candidates',index.datasets[0].pageUrl),'utf8');
    assert.equal(candidateJson.candidateReview.entities.length,1);
    assert.equal(candidateJson.entityCount,null);
    assert.deepEqual(candidateJson.rows,[]);
    assert.match(candidateHtml,/发起人关联企业/);
    assert.match(candidateHtml,/列出顺序不表示名次/);
    assert.ok(!candidateHtml.includes('javascript:'));
    config.boards[0].status = 'planned';
    writeFileSync(configPath, JSON.stringify(config));
    buildSite({configPath,outDir:'planned',basePath:'/observe/rankings/'});
    const planned = JSON.parse(readFileSync(join(root,'planned',index.datasets[0].url),'utf8'));
    assert.equal(planned.status,'planned');
    assert.equal(planned.sampleCount,null);
    assert.equal(planned.reportable,false);
    assert.deepEqual(planned.rows,[]);
    const plannedPage = readFileSync(join(root,'planned',index.datasets[0].pageUrl),'utf8');
    assert.match(plannedPage,/待采样，尚未发布名次/);
    assert.doesNotMatch(plannedPage,/首期采样中/);
    assert.match(readFileSync(join(root,'planned','index.html'),'utf8'),/待采样，尚未发布名次/);
    assert.match(readFileSync(join(root,'planned','index.html'),'utf8'),/<base href="\/observe\/rankings\/">/);
    assert.throws(()=>buildSite({configPath,outDir:'invalid-base',basePath:'https://example.com/'}),/挂载路径/);
    assert.equal(JSON.parse(readFileSync(join(root,'planned','data','index.json'),'utf8')).datasets[0].status,'planned');
    cohort.issue='2026-09';
    writeFileSync(join(root,'cohort.json'),JSON.stringify(cohort));
    assert.throws(()=>buildSite({configPath,outDir:'wrong-issue'}),/期号/);
    delete config.cohort;
    config.issue = '../escape';
    writeFileSync(configPath,JSON.stringify(config));
    assert.throws(() => buildSite({configPath,outDir:'rejected'}), /YYYY-MM/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
