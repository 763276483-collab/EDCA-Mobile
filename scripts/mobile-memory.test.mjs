// Synthetic data only. Exercise the same TS modules Vite packages into the APK.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { build } from "vite";

async function load(file) {
  const input = fileURLToPath(new URL("../src/" + file, import.meta.url));
  const { output } = await build({
    configFile: false, logLevel: "silent",
    build: { write: false, minify: false, rollupOptions: {
      input, preserveEntrySignatures: "strict", output: { format: "es", inlineDynamicImports: true }
    } }
  });
  return import("data:text/javascript;base64," + Buffer.from(output[0].code).toString("base64"));
}

const { readableSpaces, sameSpaces } = await load("api/memorySpaces.ts");
const { syncMemoryRows, readableMemories, planSync, isMemoryDenied, pruneObservedEdits } = await load("api/memorySync.ts");
const { matchesScope, memoryResults, defaultFilter, readGroups, tagOptions, confirmed } = await load("api/memorySearch.ts");
const { makeSky, getKindLabel } = await load("components/constellation.ts");
const { isFusion, fusionIds, canDeleteMemory, cachedFusionSources, onlineFusionSources,
  StaleFusion, withoutMemory } = await load("api/memoryFusion.ts");
const row = (id, extra = {}) => ({
  memory_id: String(id), space_id: "a", speaker: "user", status: "active",
  summary: "纸桥计划的手机阅读偏好", verbatim_quote: "纸桥计划的手机阅读偏好是跟随系统主题。",
  keywords: ["纸桥计划", "安卓"], entities: ["安卓"], pinned: false,
  recorded_at: "2026-06-05T11:00:00Z", ...extra,
});
const manifest = list => list.map(({ memory_id, recorded_at: updated_at, pinned }) =>
  ({memory_id, updated_at, pinned}));
const opts = {full: false, valid: () => true};

test("An unchanged manifest needs no batch or full download", async () => {
  const current = [row(1), row(2)];
  const api = { memoriesManifest: async () => ({items: manifest(current), total: 2}) };
  assert.equal((await syncMemoryRows(api, current, opts)).rows, current);
});

test("Changes sync in server order, dropped and concurrently deleted ids stay gone", async () => {
  const current = [row(1), row(2), row(3)];
  const remote = [row(4), row(2, {pinned: true}), row(1)];
  let pruned;
  const result = await syncMemoryRows({
    memoriesManifest: async () => ({items: manifest(remote)}),
    memoriesBatch: async ids => {
      assert.deepEqual(ids, ["4", "2"]);
      return {memories: [remote[0], row("unexpected")]};
    }
  }, current, {...opts, onPruned: rows => {pruned = rows;}});
  // The pin change also invalidates cached row 2, even before the batch.
  assert.deepEqual(pruned, [current[0]]);
  assert.deepEqual(result.rows.map(m => m.memory_id), ["4", "1"]);
  assert.equal(result.rows[1], current[0]);
});

test("Gateway size limit splits a large first read without losing order", async () => {
  const list = Array.from({length: 151}, (_,i) => row(i));
  const lengths = [];
  const result = await syncMemoryRows({
    listMemories: async () => { throw {status: 413}; },
    memoriesManifest: async () => ({items: manifest(list)}),
    memoriesBatch: async ids => {
      lengths.push(ids.length);
      if (ids.length > 25) throw {code: "response_too_large"};
      return {memories: ids.map(id => row(id)).reverse()};
    }
  }, [], opts);
  assert.equal(Math.max(...lengths), 60);
  assert.equal(result.full, true);
  assert.deepEqual(result.rows.map(m => m.memory_id), list.map(m => m.memory_id));
});

test("Invalid responses cannot silently replace the previous collection", async () => {
  const current = [row(1)];
  assert.throws(() => planSync(manifest([...current,...current]), current, false));
  assert.throws(() => readableMemories([{}]));
  assert.throws(() => readableMemories([row(1),row(1,{space_id:"b"})]));
  await assert.rejects(syncMemoryRows({memoriesManifest: async () => ({items:[], total:1})}, current, opts));
  assert.equal(current.length, 1);
});

test("No retry after revocation or a connection switch", async () => {
  for (const error of [{status:401}, {status:403}, {code:"device_not_authorized"}]) {
    assert.equal(isMemoryDenied(error), true);
    await assert.rejects(syncMemoryRows({listMemories: async () => {throw error;}}, [], opts), e => e === error);
  }
  assert.equal(isMemoryDenied({status:503}), false);
  let live = true;
  await assert.rejects(syncMemoryRows({listMemories: async () => {
    live = false; return {memories:[row(2)]};
  }}, [], {...opts, valid: () => live}), /已取消/);
});

test("Manual read sees edits with unchanged timestamps and excludes internal metadata", async () => {
  const edited = row(1, {keywords:["新标签"], _vector:[1], internal:"private"});
  const result = await syncMemoryRows({listMemories: async () => ({memories:[
    edited, row(2,{status:"superseded"}), row(3,{deleted_at:"2026-06-01"})
  ]})}, [row(1)], {...opts, full:true});
  assert.equal(result.rows.length, 1);
  assert.deepEqual(result.rows[0].keywords, ["新标签"]);
  assert.ok(!("_vector" in result.rows[0]) && !("internal" in result.rows[0]));
});

test("Local multi-term results survive semantic top-K, scope and local-only restrictions", () => {
  const local = Array.from({length:300}, (_,i) => row(i));
  const remote = [...local.slice(0,20), row("similar"), row("other",{space_id:"b"})];
  const find = filter => memoryResults(local, remote, "纸桥  安卓", "a", "all", filter);
  const {rows, semantic} = find(defaultFilter);
  assert.equal(rows.length, 301);
  assert.deepEqual([...semantic], ["similar"]);
  assert.equal(find({...defaultFilter,local:true}).rows.length,300);
  assert.equal(find({...defaultFilter,tag:"纸桥"}).rows.length,0);
  assert.equal(tagOptions(local, "a").find(t=>t.label==="安卓").count,300);
});

test("Pending entries do not qualify as either confirmed or a decision", () => {
  const item = row(1,{curation_status:"user_confirmed", category:"项目约定", status:"pending_confirm"});
  const matches = (record,scope) => matchesScope(record, "a", "all", {...defaultFilter,scope});
  assert.ok(matches(item,"pending"));
  for (const scope of ["confirmed","decision"]) {
    assert.equal(matches(item,scope),false);
    assert.ok(matches({...item,status:"active"},scope));
  }
});

test("Display folding preserves source, device, time, confirmation and event boundaries", () => {
  const pair = [row(1),row(2,{recorded_at:"2026-06-05T11:30:00Z"})];
  assert.deepEqual(readGroups(pair, true), [{first:pair[0], rest:[pair[1]]}]);
  assert.equal(readGroups(pair, false).length, 2);
  for (const change of [
    {space_id:"b"}, {keywords:["桌面"]}, {pinned:true}, {source_agent:"reader"},
    {curation_status:"user_confirmed"}, {status:"pending_confirm"}, {valid_to:"2026-06-04"},
    {recorded_at:"2026-06-05T12:01:00Z"}, {effective_at:"2026-06-01T11:00:00Z"}
  ]) assert.equal(readGroups([pair[0],row(3,change)],true).length,2);
  const event = {verbatim_quote:"本次是纸桥计划的第三次阅读打卡。"};
  assert.equal(readGroups([row(1,event),row(2,event)],true).length,2);
});

test("Neither keywords nor fusion sources link across spaces in the starfield", () => {
  const sky = makeSky([row(1),row(2),row(3,{space_id:"b",fusion:{source_ids:["1","missing"]}})]);
  assert.equal(sky.links.has("3"), false);
  assert.equal(sky.links.get("1").length,1);
  assert.equal(sky.overview.length,1);
});

const versioned = (id, revision, extra = {}) => row(id, {revision, ...extra});
const indexOf = rows => rows.map(({memory_id,space_id,revision,pinned,recorded_at:updated_at}) =>
  ({memory_id,space_id,revision,pinned,updated_at}));
const original = (id, extra = {}) => versioned(id, "orig-" + id, {
  kind: "fact", summary: "原始摘要 " + id, verbatim_quote: "原始引用 " + id, ...extra,
});
const fused = (extra = {}) => versioned("fusion", "v1.digest-A", {
  kind:"fused", source_agent:"edca_fusion", speaker:"assistant", summary:"整理后的表述",
  verbatim_quote:"不应保存的合成引文", category:"项目决策", curation_status:"user_confirmed",
  fusion: {
    topic:"显示偏好", state:"review", strategy:"merge_keep_sources", auto_eligible:false,
    source_ids:["rec1","rec2"], sources:[original("rec1"),original("rec2")],
    source_groups:[1,1], evidence_groups:1, effective_support:1.14,
    source_weights:[.52,.48], privateMetadata:"测试指纹"
  }, ...extra,
});

test("A new revision replaces text, labels and confidence even at the same instant", async () => {
  const a = versioned("a","v1.old",{confidence:.2});
  const b = versioned("b","digest2");
  const update = versioned("a","opaque-next",{summary:"修订正文",keywords:["新标签"],confidence:.96});
  for (const full of [true,false]) {
    const calls = [];
    const result = await syncMemoryRows({
      memoriesManifest: async () => ({items:indexOf([update,b])}),
      memoriesBatch: async ids => {calls.push(ids); return {memories:[update]}},
    }, [a,b], {...opts,full,onPruned: rows => calls.push(rows.map(r=>r.memory_id))});
    assert.deepEqual(calls,[["b"],["a"]]);
    assert.equal(result.rows[1],b);
    assert.equal(result.rows[0].revision,"opaque-next");
    assert.equal(result.rows[0].summary,"修订正文");
    assert.equal(result.rows[0].confidence,.96);
    assert.deepEqual(result.rows[0].keywords,["新标签"]);
  }
});

test("Invalidate changed records before any batch including an interrupted second batch", async () => {
  const current = Array.from({length:125},(_,i)=>versioned(i,"old"));
  const latest = current.map((m,i)=>i===9?m:{...m,revision:"new"});
  let persisted = current, requests = 0;
  await assert.rejects(syncMemoryRows({
    memoriesManifest: async () => ({items:indexOf(latest)}),
    memoriesBatch: async ids => {
      assert.deepEqual(persisted,[current[9]]);
      if (++requests===2) throw Error("暂时离线");
      return {memories:ids.map(id=>latest[Number(id)])};
    }
  },current,{...opts,onPruned:async rows=>{await Promise.resolve(); persisted=rows;}}),/暂时离线/);
  assert.equal(requests,2);
  assert.deepEqual(persisted,[current[9]]);
});

test("A changed authorization scope drops cached rows before requesting allowed IDs only", async () => {
  const visible = versioned(1,"same");
  const moved = versioned(2,"same");
  const foreign = versioned(3,"private",{space_id:"b"});
  const allowed = new Set(["a"]);
  const changed = versioned(4,"fresh");
  const result = await syncMemoryRows({
    memoriesManifest: async () => ({items:indexOf([foreign,visible,{...moved,space_id:"b"},changed])}),
    memoriesBatch: async ids => {
      assert.deepEqual(ids,["4"]);
      return {memories:[foreign,changed]};
    }
  },[visible,moved,foreign],{...opts,allowed,onPruned:rows=>assert.deepEqual(rows,[visible])});
  assert.deepEqual(result.rows.map(m=>m.memory_id),["1","4"]);
  assert.deepEqual(readableMemories([foreign],allowed),[]);
});

test("A racing revision or space mismatch never reinstalls an old body", async () => {
  const old = versioned(1,"old"), fresh = versioned(1,"new");
  for (const wrong of [old, row(1), {...fresh,space_id:"b"}]) {
    let retained;
    await assert.rejects(syncMemoryRows({
      memoriesManifest: async () => ({items:indexOf([fresh])}),
      memoriesBatch: async () => ({memories:[wrong]}),
    },[old],{...opts,onPruned:rows=>{retained=rows;}}), /同步期间/);
    assert.deepEqual(retained,[]);
  }
  for (const revision of ["",1,[],{}]) {
    assert.throws(()=>planSync([{memory_id:"1", revision}],[old],false));
    assert.throws(()=>readableMemories([versioned(1,revision)]));
  }
});

test("Authorization denial and scope cancellation stop incremental reads", async () => {
  const current = [versioned("id","r1")];
  const error = {code:"operation_not_allowed",status:403};
  await assert.rejects(syncMemoryRows({memoriesManifest: async()=>{throw error;}},current,opts),e=>e===error);
  const cancel = new AbortController();
  let batches=0;
  await assert.rejects(syncMemoryRows({
    memoriesManifest:async()=>({items:indexOf([versioned("id","r2")])}),
    memoriesBatch:async()=>{batches++;return {memories:[]};}
  },current,{...opts,signal:cancel.signal,onPruned:()=>cancel.abort()}),/取消/);
  assert.equal(batches,0);
});

test("Old timestamp hosts, upgrades and downgrades preserve compatibility", async () => {
  const plain=row("legacy"), modern=versioned("legacy","v1.modern");
  assert.deepEqual(planSync(manifest([plain]),[plain],false).changes,[]);
  assert.deepEqual(planSync(indexOf([modern]),[plain],false).changes,["legacy"]);
  assert.deepEqual(planSync(manifest([plain]),[modern],false).retained,[]);
  const result=await syncMemoryRows({
    memoriesManifest:async()=>{throw {status:404};},
    listMemories:async()=>({memories:[plain]})
  },[modern],opts);
  assert.equal(result.rows[0].memory_id,"legacy");
  assert.equal(result.rows[0].revision,undefined);
});

test("Only approved fields persist, never fusion bodies or an invented confirmation", () => {
  const item = readableMemories([fused({extra:"测试指纹",deliveries:[{snippet:"原始引用"}],
    importance:{internal:"测试指纹"},confidence:.85})])[0];
  const body = JSON.stringify(item);
  assert.doesNotMatch(body,/测试指纹|原始引用|原始摘要|source_weights|effective_support|不应保存|user_confirmed/);
  assert.equal(item.revision,"v1.digest-A");
  assert.equal(item.confidence,.85);
  assert.equal(item.fusion.auto_eligible,false);
  assert.deepEqual(item.fusion.source_groups,[1,1]);
  assert.equal(item.fusion.evidence_groups,1);
  assert.equal(item.verbatim_quote,undefined);
  assert.equal(getKindLabel(item),"融合摘要");
  assert.equal(confirmed(item),false);
  for (const scope of ["confirmed","decision"])
    assert.equal(matchesScope(item,"a","all",{...defaultFilter,scope}),false);
  assert.ok(matchesScope(item,"a","fused",defaultFilter));
});

test("Legacy or malformed summaries cannot trigger destructive source actions", () => {
  const raw=fused();
  for (const item of [
    {...raw,revision:undefined}, {...raw,fusion:null}, {...raw,kind:"fact"},
    {...raw,status:"pending_confirm"}, {...raw,fusion:{source_ids:["rec1","rec2"]}},
    {...raw,fusion:{...raw.fusion,auto_eligible:undefined}},
    {...raw,fusion:{...raw.fusion,state:"unknown"}},
    {...raw,fusion:{...raw.fusion,strategy:"unknown"}},
    {...raw,fusion:{source_ids:["one"]}}, {...raw,fusion:{source_ids:["a","a"]}},
    {...raw,fusion:{source_ids:["fusion","two"]}}, {...raw,fusion:{source_ids:["", "two"]}},
    {...raw,fusion:{source_ids:Array.from({length:33},(_,i)=>String(i))}},
  ]) {
    const kept=readableMemories([item])[0];
    assert.equal(isFusion(kept),true);
    assert.equal(fusionIds(kept),null);
    assert.equal(canDeleteMemory(kept),false);
    assert.equal(cachedFusionSources(kept,[original("one")]),null);
  }
  assert.ok(canDeleteMemory(raw));
  assert.ok(canDeleteMemory(original("one")));
  assert.equal(readGroups([fused(),fused({memory_id:"other"})],true).length,2);
});

test("Online disclosure uses just the one summary ID, verifies provenance and strips extras", async () => {
  const raw=fused(), cached=readableMemories([raw])[0];
  const controller=new AbortController();
  const result=await onlineFusionSources({memoriesBatch:async(ids,signal)=>{
    assert.equal(signal,controller.signal);
    assert.deepEqual(ids,["fusion"]);
    return {memories:[raw]};
  }},cached,controller.signal);
  assert.deepEqual(result.map(r=>r.memory_id),["rec1","rec2"]);
  assert.equal(result[0].verbatim_quote,"原始引用 rec1");
  assert.equal(result[0].revision,undefined);
  assert.equal(result[0].keywords,undefined);
  assert.equal(cached.fusion.sources,undefined);
});

test("Wrong source order, identity, version, status, space and nested summaries fail closed", async () => {
  const raw=fused(), cached=readableMemories([raw])[0];
  const changedSources=sources=>({...raw,fusion:{...raw.fusion,sources}});
  const source=original("rec1");
  const cases=[[],[raw,raw],[{...raw,memory_id:"elsewhere"}],[{...raw,space_id:"b"}],
    [{...raw,revision:"v1.new"}],[{...raw,status:"superseded"}],[{...raw,fusion:null}],
    [{...raw,fusion:{...raw.fusion,source_ids:["rec2","rec1"]}}],
    [changedSources([source])],[changedSources([original("rec2"),source])],
    ...[{space_id:"b"},{kind:"fused"},{is_fused:true},{status:"pending_confirm"},{deleted_at:"2026-06-01"},
      {memory_id:"wrong"},{verbatim_quote:{unsafe:"test"}}].map(ch=>[changedSources([{...source,...ch},original("rec2")])])];
  for (const memories of cases) {
    await assert.rejects(onlineFusionSources({memoriesBatch:async()=>({memories})},
      cached,new AbortController().signal), StaleFusion);
  }
});

test("Offline checks need every original to be readable in the same space", () => {
  const item=readableMemories([fused()])[0];
  const one=original("rec1"), two=original("rec2");
  assert.deepEqual(cachedFusionSources(item,[two,one]).map(m=>m.memory_id),["rec1","rec2"]);
  for (const rows of [[one],[one,{...two,space_id:"b"}],[one,one,two],[one,{...two,status:"superseded"}],
    [one,{...two,kind:"fused"}]]) assert.equal(cachedFusionSources(item,rows),null);
  assert.deepEqual(withoutMemory([one,two,item],item),[one,two]);
  assert.deepEqual(withoutMemory([one,two,item],one),[two]);
});

test("A late bridge response cannot supply sources to the next selection", async () => {
  const controller=new AbortController();
  const delayed=onlineFusionSources({memoriesBatch:async()=>{
    controller.abort();
    return {memories:[fused()]};
  }},fused(),controller.signal);
  await assert.rejects(delayed,e=>e.name==="AbortError");
  const revoked={status:403,code:"device_not_authorized"};
  await assert.rejects(onlineFusionSources({memoriesBatch:async()=>{ throw revoked; }},
    fused(),new AbortController().signal),e=>isMemoryDenied(e));
});

test("A 5000-row profile requests only changed revisions and keeps the host order", async()=>{
  const current=Array.from({length:5000},(_,i)=>versioned(i,"r"+i));
  const expected=current.filter((_,i)=>i%13!==0).map((m,i)=>i%71===0?{...m,revision:"edited-"+i}:m).reverse();
  const byId=new Map(expected.map(m=>[m.memory_id,m]));
  const fetched=[];
  const out=await syncMemoryRows({
    memoriesManifest:async()=>({items:indexOf(expected),total:expected.length}),
    memoriesBatch:async ids=>{assert.ok(ids.length<=60);fetched.push(...ids);return {memories:ids.map(id=>byId.get(id))};},
  },current,{...opts,full:true});
  assert.deepEqual(fetched,expected.filter(m=>m.revision.startsWith("edited-")).map(m=>m.memory_id));
  assert.deepEqual(out.rows.map(m=>[m.memory_id,m.revision]),expected.map(m=>[m.memory_id,m.revision]));
});

test("A named duplicate cannot reopen an excluded space, and empty grants stay empty", () => {
  const a={space_id:"a", name:"个人生活"}, b={space_id:"b",name:"工作室"};
  const hidden={space_id:"b",excluded:true};
  for (const entries of [[b,hidden],[hidden,b]]) {
    const spaces=readableSpaces([{...a,description:"不应保留",excluded:0},...entries]);
    assert.deepEqual(spaces,[a]);
    assert.equal(sameSpaces(spaces,new Set(["a"])),true);
    assert.equal(sameSpaces(spaces,new Set(["a","b"])),false);
  }
  assert.deepEqual(readableSpaces([null,hidden,{...a,deleted_at:"2026-01-01"},{space_id:"all",name:"全部空间"}]),[]);
  assert.deepEqual(readableSpaces(undefined),[]);
  assert.ok(sameSpaces([],new Set()));
  assert.deepEqual(readableMemories([row("a")],new Set()),[]);
});

test("A malformed hydrated summary cannot authorize source links or deletion offline", () => {
  const raw=fused();
  for (const sources of [null, [], [original("rec1")],
      [original("rec1"), original("rec2",{space_id:"outside"})],
      [original("rec2"), original("rec1")]]) {
    const [kept]=readableMemories([{...raw,fusion:{...raw.fusion,sources}}]);
    assert.equal(kept.fusion,null);
    assert.equal(canDeleteMemory(kept),false);
    assert.equal(cachedFusionSources(kept,[original("rec1"),original("rec2")]),null);
  }
});

test("Repeated cache projection keeps verified metadata without retaining any quotation bodies", () => {
  const once=readableMemories([fused()],new Set(["a"]));
  const twice=readableMemories(JSON.parse(JSON.stringify(once)),new Set(["a"]));
  assert.deepEqual(twice,once);
  assert.deepEqual(fusionIds(twice[0]),["rec1","rec2"]);
  assert.ok(canDeleteMemory(twice[0]));
});

test("A versioned search invalidates stale local hits and dependent digests before resync", () => {
  const one=original("rec1"), two=original("rec2"), digest=readableMemories([fused()])[0];
  const current=[one,two,digest], edited={...one,revision:"changed",summary:"新正文"};
  assert.deepEqual(pruneObservedEdits(current,[edited]),[two]);
  assert.deepEqual(pruneObservedEdits(current,[{...one,space_id:"other"}]),[two]);
  assert.equal(pruneObservedEdits(current,[one,two]),current);
  assert.equal(pruneObservedEdits(current,[{...edited,revision:undefined}]),current);
  assert.equal(pruneObservedEdits(current,[original("bounded-result")]),current);
  assert.equal(current[0].summary,one.summary);
});
