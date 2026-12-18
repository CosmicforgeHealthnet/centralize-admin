#!/usr/bin/env python3
"""Read-only Karryam deployment inventory. Run on the authorized staging host.

Uses Docker inspect and SELECT-only transactions in the two integration services.
Never prints environment values, credentials, source business rows or policy keys.
Does not restart services, change flags, enroll principals or grant staff access.
"""
import argparse
import datetime
import json
import os
import socket
import subprocess

SERVICES = [
    ("Analytics Service", "analytics-service", ["karrygo-analytics-service"]),
    ("Support/Dispute Service", "support-dispute-service", ["karrygo-support-dispute-service"]),
    ("Payment/Wallet Service", "payment-wallet-service", ["karrygo-payment-wallet-service"]),
    ("Verification/Compliance Service", "verification-compliance-service", ["karrygo-verification-staging"]),
    ("Notification Service", "notification-service", ["karrygo-notification-service"]),
    ("Taxi Service", "driver-taxi-service", ["karrygo-taxi-service"]),
    ("Customer Service", "customer-service", ["karrygo-customer-service"]),
    ("Dispatch/Delivery Service", "driver-dispatch-delivery-service", ["karrygo-dispatch-delivery-service"]),
    ("Hauling Service", "driver-hauling-service", ["karrygo-hauling-service"]),
    ("Fleet Partner Service", "fleet-partner-service", ["karrygo-fleet-partner-api"]),
    ("Media/File Service", "media-file-service", ["karrygo-media-file-service"]),
    ("Pricing Service", "pricing-service", ["karrygo-pricing-service"]),
    ("Vendor Service", "vendor-service", ["karrygo-vendor-api-staging"]),
    ("Referral Service", "referral-service", ["karrygo-referral-service"]),
    ("Partner Service", "partner-web-service", ["karrygo-partner-web-service"]),
]

def command(args, timeout=25):
    return subprocess.run(args, capture_output=True, text=True, timeout=timeout)

def inspect(name):
    result = command(["docker", "inspect", name])
    return json.loads(result.stdout)[0] if result.returncode == 0 else None

def rollout_readiness(bridge, worker):
    project = "cf-product-admin-staging"
    app_name = f"{project}-karryam-admin-1"
    worker_name = f"{project}-karryam-admin-worker-1"
    admin = "cf-staging-admin-private"
    source = "cf-staging-karryam-bridge"
    database = "cf-staging-karryam-admin-db"
    allowed = {
        admin: {app_name, f"{project}-product-integration-core-1"},
        source: {app_name, worker_name, "karrygo-admin-backoffice-service"},
        database: {app_name, worker_name, f"{project}-karryam-admin-db-1"},
    }

    def container_state(item, name, expected):
        if not item:
            return {"present": False}
        host = item["HostConfig"]
        networks = set(item["NetworkSettings"]["Networks"])
        uid = command(["docker", "exec", name, "id", "-u"])
        return {
            "present": True, "running": item["State"]["Running"],
            "unprivileged": host["Privileged"] is False,
            "unpublished": not host["PortBindings"],
            "uid_matches": uid.returncode == 0 and uid.stdout.strip() == "10001",
            "network_set_matches": networks == expected,
            "missing_expected_networks": sorted(expected - networks),
            "unexpected_network_count": len(networks - expected),
            "image_id": item["Image"],
        }

    def network_state(name):
        result = command(["docker", "network", "inspect", name])
        if result.returncode:
            return {"present": False}
        network = json.loads(result.stdout)[0]
        members = {member["Name"] for member in (network.get("Containers") or {}).values()}
        return {"present": True, "internal": network["Internal"],
                "unexpected_member_count": len(members - allowed[name])}

    attached = bridge["NetworkSettings"]["Networks"].get(source) if bridge else None
    app = inspect(app_name)
    return {
        "app": container_state(app, app_name, {admin, source, database}),
        "worker": container_state(worker, worker_name, {source, database}),
        "networks": {network: network_state(network) for network in allowed},
        "bridge_address_matches_pin": bool(attached and attached["IPAddress"] == "10.231.12.10"),
    }

def environment(item):
    return dict(value.split("=", 1) for value in item["Config"]["Env"] if "=" in value)

def environment_class(item, key):
    values = [entry.partition("=")[2] for entry in item["Config"]["Env"] if entry.startswith(key + "=")]
    if not values:
        return "UNSET"
    if len(values) != 1:
        return "AMBIGUOUS"
    return {"staging": "STAGING", "production": "PRODUCTION"}.get(values[0], "OTHER")

def public_metadata(item):
    env = environment(item)
    return {
        "container": item["Name"].lstrip("/"),
        "status": item["State"]["Status"],
        "docker_health": item["State"].get("Health", {}).get("Status"),
        "app_environment": environment_class(item, "APP_ENV"),
        "image": item["Config"]["Image"], "image_id": item["Image"],
        "configured_admin_flags": {key: value.lower() in ("true", "1") for key, value in env.items()
            if "ADMIN" in key and key.endswith("_ENABLED") and value.lower() in ("true", "false", "0", "1")},
        "credential_or_policy_files_configured": sorted(key for key, value in env.items()
            if value and "ADMIN" in key and key.endswith(("_SECRET_FILE", "_POLICY_FILE", "_POLICY_KEYS_FILE", "_CONTEXT_KEYS_FILE"))),
    }

def signed_policy_summary(bridge):
    path = environment(bridge).get("ADMIN_ACCESS_POLICY_FILE")
    if not path:
        return {"configured": False}
    # Read as the service user, including policies mounted in a named volume.
    result = command(["docker", "exec", bridge["Name"].lstrip("/"), "cat", path])
    if result.returncode:
        return {"configured": True, "status": "UNREADABLE"}
    try:
        document = json.loads(result.stdout)["document"]
        expires = datetime.datetime.fromisoformat(document["expires_at"].replace("Z", "+00:00"))
        if expires.tzinfo is None or type(document["version"]) is not int:
            raise ValueError("Malformed policy metadata")
        return {
            "configured": True, "version": document["version"], "expires_at": expires.isoformat(),
            "rule_count": len(document["rules"]),
            "expiration": "EXPIRED" if expires <= datetime.datetime.now(datetime.timezone.utc) else "NOT_EXPIRED",
            "rules": [{key: rule[key] for key in ("capability", "owner", "source_contract", "roles", "purposes") if key in rule}
                      for rule in document["rules"]],
        }
    except (AttributeError, KeyError, TypeError, ValueError):
        return {"configured": True, "status": "MALFORMED"}


def signed_feed_probe(worker):
    # Use the running worker's own pre-enrolled workload identity. A page read
    # writes no cursor, sends no acknowledgement and emits no event payload.
    labels = worker["Config"].get("Labels") or {}
    if (labels.get("com.docker.compose.project"), labels.get("com.docker.compose.service")) != (
        "cf-product-admin-staging", "karryam-admin-worker"
    ) or not worker["State"]["Running"]:
        return {"result": "WORKER_UNAVAILABLE"}
    script = """const {randomUUID}=require('node:crypto');
const {loadConfig}=require('./src/config');
const {createBridgeClient}=require('./src/bridge/client');
const safe=(value)=>typeof value==='string' && /^[A-Z][A-Z_0-9]{0,95}$/.test(value) ? value : null;
(async()=>{
  const config=loadConfig();
  if(config.environment!=='staging') return {result:'ENVIRONMENT_REFUSED'};
  if(!config.enabled || !config.bridge.enabled || !config.feed.enabled) return {result:'FEED_DISABLED'};
  const {feed}=config;
  const client=createBridgeClient(config.bridge);
  const now=Date.now();
  const results=[];
  for(const scope of feed.scopes){
    const {market,organization,zone,tenant}=scope;
    const staff={sub:feed.subject,role:feed.role,sessionId:'feed-'+randomUUID(),authTime:Math.floor(now/1000),
      acr:feed.acr,workload:true,market,organization,zone,tenant};
    try {
      const {result}=await client.call('hq.events.feed',{staff,query:{market,organization,zone,tenant,purpose:feed.purpose,
        start:new Date(now-86400000).toISOString(),end:new Date(now).toISOString(),limit:1}});
      results.push({result:'SUCCESS',head_sequence:result.head_sequence});
    } catch(e) {
      results.push({result:safe(e.category)||'FAILED',reason:safe(e.reason),status:Number.isInteger(e.status)?e.status:null});
    }
  }
  return {result:results.length && results.every(r=>r.result==='SUCCESS')?'SUCCESS':'INCOMPLETE',partitions:results};
})().then(r=>console.log(JSON.stringify(r))).catch(e=>console.log(JSON.stringify({result:safe(e.reason)||'FAILED'})));"""
    try:
        result = command(["docker", "exec", worker["Name"].lstrip("/"), "node", "-e", script], timeout=55)
        if result.returncode == 0:
            return json.loads(result.stdout)
    except (subprocess.TimeoutExpired, ValueError):
        pass
    return {"result": "PROBE_UNAVAILABLE"}

def compare_signed_catalog(include_catalogs=False):
    # Reuse PIC's actual staging endpoint and enrolled signer. The existing
    # active catalog is read with the service's own role in a read-only transaction.
    script = r"""const { Client } = require('pg');
const { loadConfig } = require('./src/config');
const { clientFor } = require('./src/registry/endpoints');
const C = require('../../packages/admin-contracts');
(async () => {
  const config = loadConfig();
  if (!config.enabled || config.environment !== 'staging') return { result: 'ENVIRONMENT_REFUSED' };
  const db = new Client({connectionString: config.databaseUrl, connectionTimeoutMillis: 3000, statement_timeout: 5000});
  let row;
  await db.connect();
  try {
    await db.query('BEGIN READ ONLY');
    const { rows } = await db.query(
      'SELECT p.product_id,p.endpoint_ref,p.environment,p.workload_identity,p.service_instance_id,p.approved_signer_kid,' +
      'p.manifest_revision,c.revision AS active_revision,c.catalog,c.catalog_digest ' +
      'FROM hq_integration.hq_product_admins p JOIN hq_integration.hq_product_admin_contracts c ' +
      'ON c.id=p.current_contract_id AND c.product_admin_id=p.id AND c.status=\'ACTIVE\' ' +
      'WHERE p.product_id=$1 AND p.environment=$2 AND p.lifecycle_status=$3',
      ['karryam','staging','ENABLED']);
    if (rows.length !== 1) return { result: 'ACTIVE_CONTRACT_NOT_FOUND' };
    [row] = rows;
    await db.query('COMMIT');
  } finally { await db.end(); }
  if (!row.approved_signer_kid || !config.trustStore.isCurrent()) return { result: 'TRUST_NOT_CURRENT' };
  const response = await clientFor(config.endpoints, row).getManifest();
  if (response.status !== 200) return { result: 'MANIFEST_UNAVAILABLE' };
  const verified = C.verifyManifest(response.json.result, {
    trustStore: config.trustStore, now: Date.now(),
    expected: { productId: 'karryam', environment: 'staging', serviceInstanceId: row.service_instance_id,
      workloadIdentity: row.workload_identity, signerKid: row.approved_signer_kid, minimumRevision: row.manifest_revision || undefined },
  });
  const { product_id, protocol, capabilities, datasets, event_families } = verified.manifest;
  const liveCatalog = { product_id, protocol, capabilities, datasets, event_families };
  const comparison = C.compareCatalogs(row.catalog, liveCatalog);
  const catalogs = process.argv.includes('private-catalogs') ? { approved_catalog: row.catalog, live_catalog: liveCatalog } : {};
  return { result: 'VERIFIED', active_revision: row.active_revision, manifest_revision: verified.manifest.manifest_revision,
    catalog_digest_matches: row.catalog_digest === verified.catalogDigest,
    live_manifest_expires_at: verified.expiresAt, decision: comparison.decision, changes: comparison.changes, ...catalogs };
})().then(r => console.log(JSON.stringify(r))).catch(e => {
  const reason = typeof e.reason === 'string' && /^[A-Z0-9_]{2,96}$/.test(e.reason) ? e.reason : 'COMPARISON_FAILED';
  console.log(JSON.stringify({ result: reason }));
});"""
    try:
        args = ["docker", "exec", "--user", "10002:10002",
                "cf-product-admin-staging-product-integration-core-1", "node", "-e", script]
        if include_catalogs:
            args.extend(["--", "private-catalogs"])
        result = command(args, timeout=20)
        if result.returncode == 0:
            return json.loads(result.stdout)
    except (subprocess.TimeoutExpired, ValueError):
        pass
    return {"result": "PROBE_UNAVAILABLE"}


def database_checks(container, env_name, queries):
    # This code runs inside the service, using only its own existing runtime DB role.
    script = """const {Client}=require('pg');
const db=new Client({connectionString:process.env[ENV_NAME],connectionTimeoutMillis:3000,statement_timeout:5000});
(async()=>{
  await db.connect();
  for(const [check,sql] of QUERIES){
    await db.query('BEGIN READ ONLY');
    try {
      const {rows}=await db.query(sql);
      console.log(JSON.stringify({check,rows}));
    } catch(e) {
      console.log(JSON.stringify({check,check_failed:true,code:e.code||'QUERY_FAILED'}));
      process.exitCode=1;
    } finally {
      await db.query('ROLLBACK');
    }
  }
})().catch(e=>{console.log(JSON.stringify({check_failed:true,code:e.code||'QUERY_FAILED'}));process.exitCode=1;})
.finally(()=>db.end());"""
    script = script.replace("ENV_NAME", json.dumps(env_name)).replace("QUERIES", json.dumps(queries))
    try:
        result = command(["docker", "exec", container, "node", "-e", script], timeout=10+6*len(queries))
    except subprocess.TimeoutExpired:
        return {"succeeded": False, "checks": [{"check_failed": True, "code": "TIMEOUT"}]}
    rows = []
    for line in result.stdout.splitlines():
        if line.startswith("{"):
            rows.append(json.loads(line))
    return {"succeeded": result.returncode == 0, "checks": rows}

def public_summary(output):
    # GitHub Actions artifacts in this repository are public. Keep consistent
    # partition labels within this report without publishing scope identifiers.
    comparison = output.get("signed_catalog_comparison", {})
    comparison.pop("approved_catalog", None)
    comparison.pop("live_catalog", None)
    changes = comparison.pop("changes", [])
    if changes:
        counts = {}
        for change in changes:
            key = change["severity"] + ":" + change["kind"]
            counts[key] = counts.get(key, 0) + 1
        comparison["change_counts"] = counts
    output["signed_policy"].pop("rules", None)
    labels = {}
    for service in ("hq", "karryam_admin"):
        for check in output[service]["checks"]:
            for row in check.get("rows", []):
                row.pop("approved_signer_kid", None)
                key = row.get("partition_key")
                if key is not None:
                    row["partition_key"] = labels.setdefault(key, f"partition-{len(labels)+1}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    modes = parser.add_mutually_exclusive_group()
    modes.add_argument("--public-summary", action="store_true", help="omit policy rules, signer IDs and real partition identifiers")
    modes.add_argument("--catalog-review", action="store_true", help="export protected catalog comparison for staging owners")
    args = parser.parse_args()
    if args.catalog_review:
        if os.geteuid() != 0 or socket.gethostname().split(".")[0] != "vmi3171522":
            parser.error("catalog review requires root on the authorized staging VPS")
        print(json.dumps(compare_signed_catalog(include_catalogs=True), indent=2))
        return
    output = {"checked_at_utc": datetime.datetime.now(datetime.timezone.utc).isoformat(),
        "read_only": True, "source_services": [], "caveat": "Running containers and static flags do not prove an authorized live source read."}
    for title, owner, names in SERVICES:
        found = next((item for name in names if (item := inspect(name))), None)
        output["source_services"].append({"service": title, "owner": owner,
            "runtime": public_metadata(found) if found else None,
            "not_found_meaning": None if found else "No container matched the known names; this is not proof the service is absent elsewhere."})
    bridge = inspect("karrygo-admin-backoffice-service")
    output["bridge"] = public_metadata(bridge) if bridge else None
    if bridge:
        output["bridge"]["exact_container_name"] = bridge["Name"] == "/karrygo-admin-backoffice-service"
        output["bridge"]["admin_environment"] = environment_class(bridge, "ADMIN_ENVIRONMENT")
    worker = inspect("cf-product-admin-staging-karryam-admin-worker-1")
    output["karryam_admin_worker"] = public_metadata(worker) if worker else None
    output["rollout_readiness"] = rollout_readiness(bridge, worker)
    output["signed_feed_probe"] = signed_feed_probe(worker) if worker else {"result": "WORKER_UNAVAILABLE"}
    output["signed_policy"] = signed_policy_summary(bridge) if bridge else {"configured": False}
    output["signed_catalog_comparison"] = compare_signed_catalog()
    output["hq"] = database_checks("cf-product-admin-staging-product-integration-core-1", "PIC_DATABASE_URL", [
        ("products", """SELECT product_id,lifecycle_status,health_status,health_checked_at,sync_status,drift_status,
            operations_enabled,approved_signer_kid,manifest_revision,manifest_expires_at
            FROM hq_integration.hq_product_admins WHERE product_id='karryam' AND environment='staging'"""),
        ("maintenance", """SELECT a.actor_type,a.action,a.outcome,a.occurred_at,
                   a.metadata->>'contract_revision' AS revision
            FROM hq_integration.hq_product_admin_security_audit a
            JOIN hq_integration.hq_product_admins p ON p.id=a.product_admin_id
            WHERE p.product_id='karryam' AND p.environment='staging' AND a.actor_type='SERVICE'
              AND a.actor_id='service:pic-contract-maintenance' AND a.action='integration.contract.activate'
            ORDER BY a.occurred_at DESC LIMIT 5"""),
        ("subscriptions", """SELECT d.dataset_id,s.consumer_department,s.status,s.enabled,s.coverage,s.gap_status,
            s.quarantined_count,s.freshness_target_seconds,s.last_success_at,s.last_source_observation_at,s.last_reconciliation_at
            FROM hq_integration.hq_product_admin_subscriptions s
            JOIN hq_integration.hq_product_admins a ON a.id=s.product_admin_id
            JOIN hq_integration.hq_product_admin_datasets d ON d.id=s.dataset_row_id
            WHERE a.product_id='karryam' AND a.environment='staging' ORDER BY d.dataset_id"""),
        ("dataset_cursors", """SELECT d.dataset_id,c.partition_key,c.head_sequence,c.last_sequence,c.acked_sequence,
            c.head_sequence-c.last_sequence AS commit_lag,c.last_sequence-c.acked_sequence AS ack_lag,
            c.gap_from,c.gap_to,c.last_success_at
            FROM hq_integration.hq_product_admin_sync_cursors c
            JOIN hq_integration.hq_product_admin_subscriptions s ON s.id=c.subscription_id
            JOIN hq_integration.hq_product_admin_datasets d ON d.id=s.dataset_row_id
            JOIN hq_integration.hq_product_admins a ON a.id=s.product_admin_id
            WHERE a.product_id='karryam' AND a.environment='staging' ORDER BY d.dataset_id,c.partition_key"""),
        ("metric_observations", """SELECT DISTINCT ON (m.dataset_id,m.metric_id,m.scope_key)
            m.dataset_id,m.metric_id,m.value_state,(m.value=0) AS observed_zero,m.source_observed_at,m.freshness,m.coverage,m.source_sequence
            FROM hq_integration.hq_product_admin_metrics m
            JOIN hq_integration.hq_product_admins a ON a.id=m.product_admin_id
            WHERE a.product_id='karryam' AND a.environment='staging'
            ORDER BY m.dataset_id,m.metric_id,m.scope_key,m.window_end DESC,m.updated_at DESC,m.id""")])
    output["karryam_admin"] = database_checks("cf-product-admin-staging-karryam-admin-1", "KARRYAM_ADMIN_DATABASE_URL", [
        ("feed_partitions", """SELECT partition_key,head_sequence,last_sequence,acked_sequence,
            head_sequence-last_sequence AS commit_lag,last_sequence-acked_sequence AS ack_lag,
            contract_revision,hold_reason,last_error_code,last_success_at,last_ack_at,
            (SELECT count(*) FROM karryam_admin.entity_version_gaps g WHERE g.partition_key=p.partition_key AND g.repaired_at IS NULL) AS open_gaps,
            (SELECT count(*) FROM karryam_admin.event_quarantine q WHERE q.partition_key=p.partition_key AND q.resolved_at IS NULL) AS open_quarantine
            FROM karryam_admin.bridge_feed_partitions p ORDER BY partition_key"""),
        ("projection_counts", """SELECT partition_key,source_service,entity_type,coverage,tombstone,count(*) AS records,
            max(occurred_at) AS latest_source_event FROM karryam_admin.entity_projections
            GROUP BY partition_key,source_service,entity_type,coverage,tombstone
            ORDER BY partition_key,source_service,entity_type,coverage,tombstone"""),
        ("recent_runs", """SELECT stage,trigger_kind,partition_key,status,error_code,started_at,finished_at
            FROM karryam_admin.sync_runs ORDER BY started_at DESC LIMIT 50"""),
        ("dataset_outbox", """SELECT h.dataset_id,h.partition_key,h.head_sequence,a.acked_sequence,a.acked_at
            FROM karryam_admin.hq_outbox_heads h
            LEFT JOIN karryam_admin.hq_outbox_acks a USING (dataset_id,partition_key)
            ORDER BY h.dataset_id,h.partition_key,a.acked_at"""),
        ("source_coverage", "SELECT source_service,entity_type,bridge_coverage,bridge_open_gaps,bridge_freshness,bridge_backfill,observed_at FROM karryam_admin.source_coverage")])
    if args.public_summary:
        public_summary(output)
    print(json.dumps(output, indent=2))

if __name__ == "__main__":
    main()
