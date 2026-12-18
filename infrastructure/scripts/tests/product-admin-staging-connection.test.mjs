import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"../../..");
const p=fs.readFileSync(path.join(root,".github/workflows/product-admin-staging-ops.yml"),"utf8");
const original=fs.readFileSync(path.join(root,".github/workflows/staging.yml"),"utf8");
const operatorWorkflow=fs.readFileSync(path.join(root,".github/workflows/ca-mail-staging-ops.yml"),"utf8").replace(/\r\n/g,"\n");
test("reuses the existing staging environment and SSH credentials",()=>{
  assert.match(p,/environment: staging\b/);
  assert.ok(p.includes("VPS_HOST: 173.249.30.55"));
  assert.ok(p.includes("VPS_USER: cf-staging-deploy"));
  assert.ok(p.includes("VPS_KEY: ${{ secrets.STAGING_SSH_KEY }}"));
  assert.ok(!p.includes("secrets.PA_STAGING_VPS_"));
  assert.ok(p.includes("cf-staging-deploy"));
  assert.ok(original.includes("cf-staging-deploy"));
});
test("pins the same client and server SSH fingerprints",()=>{
  for(const fp of ["SHA256:LSVBOgX3GxSbGvrqRUwA/BYxw2zVxdvQUQLnV6ALW+4","SHA256:sHGYhFq6RrV3KXESJX+/+89tEWQaGiSVsdkIXiFR9JQ"]) {assert.ok(p.includes(fp)); assert.ok(original.includes(fp));}
});
test("automatic staging deploy is default; credential-agent-only changes use a read-only connection check",()=>{
  assert.ok(p.includes("github.event_name == 'push' && github.ref == 'refs/heads/staging'"));
  assert.ok(p.includes('if [[ "$EVENT" == push ]]; then'));
  assert.match(p, /if \[\[ "\$AUTO_DEPLOY" == false \|\| "\$credentials_only" == true \]\]; then op=connection-check; auto=false\s+else op=deploy; auto=true; fi/);
  assert.ok(p.includes('[[ "$AUTO_CFMEET" != false ]] && cfmeet=true'));
  assert.ok(p.includes("sudo -n /usr/local/sbin/cf-product-admin-staging"));
  assert.ok(p.includes('git merge-base --is-ancestor "$BEFORE" "$sha"'));
  assert.ok(p.includes('diff --no-renames --name-only'));
  assert.match(p, /\*\) credentials_only=false; break/);
  assert.ok(p.includes("PA_AUTO_DEPLOYMENT"));
  assert.ok(!p.includes('d="/root/.cf-product-admin-staging/$BUNDLE"'));
  assert.ok(!p.includes("  workflow_run:"));
  assert.ok(p.includes('(( ok )) || exit 1'));
  assert.ok(p.includes("options: [connection-check,"));
  assert.ok(p.includes("connection-check|preflight|status"));
  assert.ok(p.includes('if [[ "$OP" != connection-check ]]; then'));
  assert.ok(p.includes("BLOCKED_PRIVILEGED_HOST_OPERATION"));
  assert.ok(p.includes("product-admin-staging-readonly-inventory.json"));
  assert.ok(p.includes("sudo_noninteractive_listing_available"));
  assert.ok(p.includes("private_networks"));
  assert.ok(p.includes("needs.plan.outputs.operation == 'deploy'"));
  assert.ok(p.includes("No unrestricted sudo or runner-uploaded code"));
  assert.ok(!p.includes("environment: product-admin-staging"));
});

test("staging release checks the canonical API CI job, not duplicate backend runs",()=>{
  const legacy=fs.readFileSync(path.join(root,".github/workflows/social-operations-ci.yml"),"utf8");
  assert.ok(!/^      - staging$/m.test(legacy));
  assert.ok(p.includes('select(.path==".github/workflows/staging.yml")'));
  assert.ok(p.includes('select(.name=="Verify Social Operations backend")'));
  assert.ok(p.includes('case "$api_status" in success) ;; missing|pending) pending=1 ;; *) ok=0 ;; esac'));
  assert.ok(original.includes("cache-from: type=gha,scope=ca-staging-api"));
});

test("the Karryam evidence operation cannot run a privileged release",()=>{
  assert.ok(p.includes("connection-check, karryam-audit,"));
  assert.ok(p.includes("op=karryam-audit; auto=false"));
  assert.ok(p.includes("! grep -Ev"));
  const start=p.indexOf('if [[ "$OP" == karryam-audit ]]; then');
  const finish=p.indexOf("exit 0",start)+"exit 0".length;
  assert.ok(start>=0 && finish>start);
  const block=p.slice(start,finish);
  assert.ok(block.includes("audit-karryam-runtime.py"));
  assert.ok(block.includes("--public-summary"));
  assert.ok(block.includes("exit 0"));
  assert.doesNotMatch(block,/sudo|compose/);
});

test("the staging plan distinguishes evidence-only, shared and unknown changes",(t)=>{
  const start=p.indexOf("          set -euo pipefail",p.indexOf("      - id: p"));
  const finish=p.indexOf("\n\n  s0:",start);
  assert.ok(start>=0 && finish>start);
  const plan=p.slice(start,finish).replace(/^          /gm,"");
  const mockedGit='git() { case "$1" in merge-base) return "${ANCESTRY_RESULT:-0}" ;; show) printf "%s\\n" "$BASE_PLAN" ;; *) printf "%s\\n" "$CHANGED_FILES" ;; esac; }';
  const audit="infrastructure/product-admin/staging/audit-karryam-runtime.py";
  const workflow=".github/workflows/product-admin-staging-ops.yml";
  const credential="infrastructure/product-admin/staging/bridge-credentials/install.sh";
  const karryamPage="apps/central-admin-web/src/app/dashboard/karryam/page.tsx";
  const karryamApp="services/karryam-admin/src/server/index.js";
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"pa-staging-plan-"));
  const output=path.join(dir,"output");
  fs.writeFileSync(output,"");
  t.after(()=>{ fs.unlinkSync(output); fs.rmdirSync(dir); });
  const ready="options: [connection-check, karryam-audit,";
  for (const [changed, expected, scope="shared", base=ready] of [
    [audit, "karryam-audit"],
    [workflow, "connection-check"],
    [[workflow,".github/workflows/ca-mail-staging-ops.yml","infrastructure/scripts/tests/product-admin-staging-connection.test.mjs"].join("\n"), "connection-check"],
    [["services/central-admin-api/package-lock.json",workflow].join("\n"), "connection-check"],
    [karryamPage, "connection-check"],
    [[karryamPage,workflow,"infrastructure/scripts/tests/product-admin-staging-connection.test.mjs"].join("\n"), "connection-check"],
    [[karryamPage,"services/central-admin-api/src/app.js"].join("\n"), "connection-check"],
    [[karryamPage,karryamApp].join("\n"), null],
    [["services/central-admin-api/package-lock.json","services/cfmeet-admin/src/server.js"].join("\n"), "deploy"],
    [[audit,credential,workflow].join("\n"), "karryam-audit"],
    [[audit,"services/karryam-admin/src/server/index.js"].join("\n"), null],
    [["services/karryam-admin/src/server/index.js","services/product-integration-core/src/server/index.js"].join("\n"), null],
    ["services/product-integration-core/src/server/index.js", "deploy"],
    ["services/karryam-admin/src/server/index.js", "deploy", "karryam"],
    [["services/karryam-admin/src/server/index.js","docs/product-admin/karryam-runbook.md"].join("\n"), "deploy", "karryam"],
    [[workflow,"infrastructure/product-admin/release/pa-staging-capability.py"].join("\n"), "connection-check"],
    [[workflow,audit,"infrastructure/product-admin/release/pa-staging-ops.sh"].join("\n"), "connection-check"],
    [["infrastructure/product-admin/release/pa-staging-ops.sh","services/karryam-admin/src/server/index.js"].join("\n"), null],
    [["infrastructure/product-admin/release/pa-staging-ops.sh",workflow].join("\n"), null, "shared", "options: [connection-check, preflight,"],
    ["infrastructure/scripts/tests/product-admin-staging-capability.test.mjs", "connection-check"],
    ["docs/product-admin/database-migration-runbook.md", "connection-check"],
    ["", null],
  ]) {
    fs.writeFileSync(output,"");
    const result=spawnSync("bash",["-s"],{
      input:mockedGit+"\n"+plan,
      encoding:"utf8",
      env:{...process.env,BEFORE:"a".repeat(40),GITHUB_SHA:"b".repeat(40),EVENT:"push",CHANGED_FILES:changed,BASE_PLAN:base,GITHUB_OUTPUT:output.replaceAll(path.sep,"/"),AUTO_DEPLOY:"",AUTO_CFMEET:"",CONFIRM:"",ANCESTRY_RESULT:"0"},
    });
    if (expected===null) assert.equal(result.status,1,result.stdout);
    else {
      assert.equal(result.status,0,result.stderr);
      const state=fs.readFileSync(output,"utf8");
      assert.ok(state.includes("operation="+expected+"\n"),state);
      assert.ok(state.includes("cfmeet="+String(expected==="deploy" && scope==="shared")+"\n"),state);
      assert.ok(state.includes("release_scope="+scope+"\n"),state);
    }
  }
});

test("the Karryam policy operator task requires the exact staging authorization",()=>{
  const start=operatorWorkflow.indexOf("          set -euo pipefail",operatorWorkflow.indexOf("Check the typed confirmation"));
  const end=operatorWorkflow.indexOf("\n\n      - uses: actions/checkout",start);
  assert.ok(start>=0 && end>start);
  const guard=operatorWorkflow.slice(start,end).replace(/^          /gm,"");
  const env={...process.env,OP:"promote-karryam-read-policy-v4",TARGET:"staging",CONFIRM:"CF-KARRYAM-STAGING-RENEWAL-20261209-001",GITHUB_REF:"refs/heads/staging",THROUGH:""};
  const run=(overrides)=>spawnSync("bash",["-s"],{input:guard,encoding:"utf8",env:{...env,...overrides}});
  assert.equal(run({}).status,0);
  for (const invalid of [{TARGET:"production"},{CONFIRM:""},{GITHUB_REF:"refs/heads/main"},{THROUGH:"40"}]) {
    assert.equal(run(invalid).status,1);
  }
  const startPromotion=operatorWorkflow.indexOf("      - name: Promote the signed Karryam");
  const endPromotion=operatorWorkflow.indexOf("      - name: Run on the VPS",startPromotion);
  const block=operatorWorkflow.slice(startPromotion,endPromotion);
  assert.match(block,/inputs\.target == 'staging'/);
  assert.match(block,/sha256sum --check --status/);
  assert.ok(block.includes("candidate=/root/karryam-policy-renewal.XjlRe7/karryam-readonly-successor.json"));
  assert.match(block,/python3 -I "\$helper" --bridge-feed-only "\$candidate"/);
  assert.match(operatorWorkflow.slice(endPromotion),/inputs\.operation != 'promote-karryam-read-policy-v4'/);
});


test("root capability rejects arbitrary operations, paths, and cross-service images",()=>{
  const helper=path.join(root,"infrastructure/product-admin/release/pa-staging-capability.py");
  const script="import runpy,sys\nv=runpy.run_path(sys.argv[1])['validate']\nd={'op':'deploy','sha':'a'*40,'pic':'ghcr.io/cosmicforgehealthnet/product-integration-core@sha256:'+'b'*64,'karryam':'ghcr.io/cosmicforgehealthnet/karryam-admin@sha256:'+'c'*64,'cfmeet':'','run':'123-1','user':'github-actions[bot]','token':'fixture_only'}\nassert v({'op':'probe'}) == {}\nassert v(d)['PA_CM_BRIDGE_MODE']=='same-host'\nfor bad in [dict(d,op='shell'),dict(d,path='/root'),dict(d,pic=d['karryam']),dict(d,sha='main'),dict(d,run='../../root'),dict(d,token='x\\ny')]:\n try: v(bad)\n except ValueError: continue\n raise AssertionError('invalid request accepted')\n";
  const result=spawnSync("python3",["-I","-c",script,helper],{encoding:"utf8"});
  assert.equal(result.status,0,result.stderr);
});

test("host capability checks CI provenance and immutable root-owned bundle",()=>{
  const helper=fs.readFileSync(path.join(root,"infrastructure/product-admin/release/pa-staging-capability.py"),"utf8");
  assert.ok(helper.includes('record.get("head_branch")!="staging"'));
  assert.ok(helper.includes('record.get("event")!="push"'));
  assert.ok(helper.includes('got!=expected'));
  assert.ok(helper.includes('metadata.get("sha")!=oid'));
  assert.ok(helper.includes('certify(data)'));
  const install=fs.readFileSync(path.join(root,"infrastructure/product-admin/release/install-staging-capability.sh"),"utf8");
  assert.ok(install.includes('NOPASSWD: /usr/local/sbin/cf-product-admin-staging ""'));
  assert.ok(install.includes('visudo -cf'));
});
