//! Fixed, read-only snapshots. Never accept commands, SQL, URIs or a replacement target.
use crate::agent::tool::{AgentTool, ToolCtx, ToolResult};
use crate::agent::tools_postgres::resolve_default_pg_db;
use crate::container::{
    docker::{DockerContainerInfo, DockerManager},
    k8s::{K8sManager, K8sPodInfo},
};
use crate::db::{
    mongo::{normalize_bson_value, MongoManager},
    mysql::MysqlManager,
    postgres::PostgresManager,
    redis::{value_to_string, RedisManager},
};
use crate::ssh::SshManager;
use async_trait::async_trait;
use mongodb::bson::{doc, Bson};
use serde_json::{json, Map, Value};
use std::{
    sync::{atomic::Ordering, Arc},
    time::{Duration, Instant},
};

const SAMPLE_LIMIT: usize = 12;
const TIMEOUT: Duration = Duration::from_secs(12);

pub(crate) enum HealthTool {
    Ssh(String, Arc<SshManager>),
    Mysql(String, Arc<MysqlManager>),
    Postgres(String, Arc<PostgresManager>),
    Redis(String, Arc<RedisManager>),
    Mongo(String, Arc<MongoManager>),
    Docker(String, Arc<DockerManager>),
    K8s(String, Arc<K8sManager>),
}

#[async_trait]
impl AgentTool for HealthTool {
    fn name(&self) -> &str {
        match self {
            Self::Ssh(..) => "ssh_health",
            Self::Mysql(..) => "mysql_health",
            Self::Postgres(..) => "postgres_health",
            Self::Redis(..) => "redis_health",
            Self::Mongo(..) => "mongo_health",
            Self::Docker(..) => "docker_health",
            Self::K8s(..) => "k8s_health",
        }
    }

    fn description(&self) -> &str {
        match self {
            Self::Ssh(..) => "Read-only Unix resource snapshot. CPU count, load averages, available memory, swap, root filesystem blocks and inodes where supported. Missing metrics are unknown.",
            Self::Mysql(..) => "Read-only MySQL global status. Current threads plus cumulative queries, slow queries, buffer-pool and lock counters. Compare samples over the same uptime.",
            Self::Postgres(..) => "Read-only PostgreSQL database snapshot. Active sessions, lock waiters, idle transactions, oldest transaction age and cumulative I/O and deadlocks. No SQL text.",
            Self::Redis(..) => "Read-only Redis INFO metrics per responding node. Memory bytes, connections, replication and cumulative hit/miss, eviction and expiration counters. No key scans.",
            Self::Mongo(..) => "Read-only MongoDB serverStatus snapshot. Connection capacity, queues, memory and operation counters. Requires serverStatus permission.",
            Self::Docker(..) => "Read-only snapshot of container states with a bounded sample of unhealthy, restarting or dead containers. Stopped containers are counted separately.",
            Self::K8s(..) => "Read-only Pod health in a single namespace. Counts by status, readiness and cumulative restarts. Returns a bounded sample of non-ready pods and container reasons.",
        }
    }

    fn parameters_schema(&self) -> Value {
        let properties = match self {
            Self::Postgres(..) => {
                json!({"database":{"type":"string","description":"Use the connection database when omitted."}})
            }
            Self::K8s(..) => {
                json!({"namespace":{"type":"string","description":"Single namespace, defaults to the bound context."}})
            }
            _ => json!({}),
        };
        json!({"type":"object","properties":properties,"additionalProperties":false})
    }

    async fn execute(&self, ctx: &ToolCtx, arguments: &str) -> ToolResult {
        let args: Map<String, Value> = match serde_json::from_str(arguments) {
            Ok(args) => args,
            Err(_) => return ToolResult::err("Expected a JSON object, use {} for default scope"),
        };
        let schema = self.parameters_schema();
        for (key, value) in &args {
            if schema["properties"].get(key).is_none() || !value.is_string() {
                return ToolResult::err(format!("Invalid health parameter: {key}"));
            }
        }
        let start = Instant::now();
        let result = tokio::select! {
            biased;
            _ = ctx.cancel.cancelled() => return ToolResult::err("巡检已取消"),
            r = tokio::time::timeout(TIMEOUT, self.snapshot(ctx, &args)) => r,
        };
        match result {
            Ok(Ok(metrics)) => ToolResult::success(json!({
                "agentId": ctx.agent_id, "observedAt": chrono::Utc::now().to_rfc3339(),
                "durationMs": start.elapsed().as_millis() as u64, "metrics":metrics,
            })),
            Ok(Err(err)) => ToolResult::err(format!("{}: {}", self.name(), err)),
            Err(_) => ToolResult::err(format!("{} 巡检超时，状态未知", self.name())),
        }
    }
}

impl HealthTool {
    async fn snapshot(&self, ctx: &ToolCtx, args: &Map<String, Value>) -> Result<Value, String> {
        let arg = |name: &str| args.get(name).and_then(Value::as_str).unwrap_or("").trim();
        match self {
            Self::Ssh(id, mgr) => {
                let session = mgr.get_session(id).await?;
                let (stdout, _, code) = session
                    .exec_with_timeout(
                        UNIX_METRICS,
                        Duration::from_secs(10),
                        &ctx.cancel.flag,
                        &ctx.cancel.notify,
                    )
                    .await?;
                if code != 0 {
                    return Err(format!("Resource probe exited with {code}"));
                }
                unix_metrics(&stdout)
            }
            Self::Mysql(id, mgr) => {
                let mut status = mgr.status(id).await?;
                if status.is_empty() {
                    return Err("No global status counters returned".into());
                }
                for val in status.values_mut() {
                    if let Some(n) = val.as_str().and_then(|s| s.parse::<u64>().ok()) {
                        *val = json!(n);
                    }
                }
                Ok(Value::Object(status))
            }
            Self::Postgres(id, mgr) => {
                let db = resolve_default_pg_db(mgr, id, arg("database")).await;
                let client = mgr.get_client(id, &db).await?;
                let row = client
                    .query_one(PG_METRICS, &[])
                    .await
                    .map_err(|e| e.to_string())?;
                let text: &str = row.try_get(0).map_err(|e| e.to_string())?;
                serde_json::from_str(text).map_err(|e| e.to_string())
            }
            Self::Redis(id, mgr) => {
                let entry = mgr.get(id).await?;
                let info = entry.exec_cmd(&redis::cmd("INFO")).await?;
                let nodes = redis_metrics(&info)?;
                Ok(
                    json!({"logicalDb":entry.cur_db.load(Ordering::Relaxed),"mode":entry.mode,"nodes":nodes}),
                )
            }
            Self::Mongo(id, mgr) => {
                let entry = mgr.must_mongo(id).await?;
                let status = entry
                    .client
                    .database("admin")
                    .run_command(doc! {"serverStatus":1,"metrics":0})
                    .await
                    .map_err(|e| e.to_string())?;
                let metrics = normalize_bson_value(&Bson::Document(status));
                mongo_metrics(&metrics)
            }
            Self::Docker(id, mgr) => {
                let client = mgr.get_client(id).await?;
                Ok(docker_metrics(&client.list_containers(true).await?))
            }
            Self::K8s(id, mgr) => {
                let client = mgr.get_client(id).await?;
                let ns = namespace(arg("namespace"), &client.default_namespace)?;
                Ok(pod_metrics(ns, &client.list_pods(ns).await?))
            }
        }
    }
}

// Only numeric values cross the observation boundary. A missing /proc on BSD
// must not turn into a zero load or a fabricated amount of available memory.
const UNIX_METRICS: &str = r#"LC_ALL=C sh -c '
getconf _NPROCESSORS_ONLN 2>/dev/null | awk "{print \"cores\", \$1}"
awk "{print \"load1\", \$1; print \"load5\", \$2; print \"load15\", \$3}" /proc/loadavg 2>/dev/null
awk "/^(MemTotal|MemAvailable|SwapTotal|SwapFree):/ {print \$1, \$2}" /proc/meminfo 2>/dev/null
df -Pk / 2>/dev/null | awk "NR==2 {print \"rootAvailableKiB\", \$4; print \"rootUsedPct\", \$5}"
df -Pi / 2>/dev/null | awk "NR==2 {print \"rootInodeUsedPct\", \$5}"
'"#;

fn unix_metrics(text: &str) -> Result<Value, String> {
    let mut result = Map::new();
    for line in text.lines() {
        let mut parts = line.split_whitespace();
        let Some(key) = parts.next() else { continue };
        let field = match key {
            "MemTotal:" => "memoryTotalKiB",
            "MemAvailable:" => "memoryAvailableKiB",
            "SwapTotal:" => "swapTotalKiB",
            "SwapFree:" => "swapFreeKiB",
            "cores" | "load1" | "load5" | "load15" | "rootAvailableKiB" | "rootUsedPct"
            | "rootInodeUsedPct" => key,
            _ => continue,
        };
        if let Some(n) = parts
            .next()
            .and_then(|s| s.trim_end_matches('%').parse::<f64>().ok())
            .filter(|n| n.is_finite() && *n >= 0.0)
        {
            result.insert(field.into(), json!(n));
        }
    }
    if result.is_empty() {
        return Err("No supported Unix resource counters returned".into());
    }
    Ok(Value::Object(result))
}

const PG_METRICS: &str = r#"
SELECT json_build_object(
    'database', current_database(), 'active', a.active, 'idleInTransaction', a.idle_tx,
    'waitingForLock', a.lock_wait, 'oldestTransactionSec', a.oldest_tx,
    'sessionsWithoutState', a.unknown_state, 'commits', d.xact_commit,
    'rollbacks', d.xact_rollback, 'blocksRead', d.blks_read, 'blocksHit', d.blks_hit,
    'tempBytes', d.temp_bytes, 'deadlocks', d.deadlocks, 'statsReset', d.stats_reset
)::text
FROM pg_stat_database d CROSS JOIN (
    SELECT count(*) FILTER (WHERE state = 'active') AS active,
        count(*) FILTER (WHERE state LIKE 'idle in transaction%') AS idle_tx,
        count(*) FILTER (WHERE wait_event_type = 'Lock') AS lock_wait,
        count(*) FILTER (WHERE state IS NULL OR state = '<insufficient privilege>') AS unknown_state,
        floor(extract(epoch FROM clock_timestamp() - min(xact_start))) AS oldest_tx
    FROM pg_stat_activity WHERE datname = current_database() AND pid <> pg_backend_pid()
) a WHERE d.datname = current_database()"#;

fn redis_metrics(info: &redis::Value) -> Result<Vec<Value>, String> {
    let mut nodes = vec![];
    let mut node = Map::new();
    for line in value_to_string(info).lines() {
        let Some((key, value)) = line.trim().split_once(':') else {
            continue;
        };
        if key == "redis_version" && !node.is_empty() {
            nodes.push(Value::Object(std::mem::take(&mut node)));
        }
        let value = match key {
            "redis_version" | "role" | "master_link_status" | "maxmemory_policy" => json!(value),
            "uptime_in_seconds"
            | "used_memory"
            | "used_memory_rss"
            | "maxmemory"
            | "connected_clients"
            | "blocked_clients"
            | "rejected_connections"
            | "evicted_keys"
            | "expired_keys"
            | "keyspace_hits"
            | "keyspace_misses"
            | "connected_slaves"
            | "master_repl_offset"
            | "slave_repl_offset"
            | "instantaneous_ops_per_sec" => {
                let Ok(n) = value.parse::<i64>() else {
                    continue;
                };
                json!(n)
            }
            _ => continue,
        };
        node.insert(key.into(), value);
    }
    if !node.is_empty() {
        nodes.push(Value::Object(node));
    }
    if nodes.is_empty() {
        return Err("No recognized INFO fields returned".into());
    }
    Ok(nodes)
}

fn mongo_metrics(info: &Value) -> Result<Value, String> {
    let mut metrics = Map::new();
    for (name, path) in [
        ("uptimeSeconds", "/uptime"),
        ("connections", "/connections/current"),
        ("availableConnections", "/connections/available"),
        ("activeConnections", "/connections/active"),
        ("queuedReaders", "/globalLock/currentQueue/readers"),
        ("queuedWriters", "/globalLock/currentQueue/writers"),
        ("residentMiB", "/mem/resident"),
        ("pageFaults", "/extra_info/page_faults"),
        (
            "cacheBytes",
            "/wiredTiger/cache/bytes currently in the cache",
        ),
        (
            "cacheMaxBytes",
            "/wiredTiger/cache/maximum bytes configured",
        ),
        ("queries", "/opcounters/query"),
        ("commands", "/opcounters/command"),
        ("updates", "/opcounters/update"),
        ("inserts", "/opcounters/insert"),
        ("deletes", "/opcounters/delete"),
    ] {
        if let Some(v) = info.pointer(path).filter(|v| v.is_number()) {
            metrics.insert(name.into(), v.clone());
        }
    }
    if metrics.is_empty() {
        return Err("No serverStatus metrics available".into());
    }
    Ok(Value::Object(metrics))
}

fn namespace<'a>(requested: &'a str, default: &'a str) -> Result<&'a str, String> {
    let ns = match (requested, default.trim()) {
        ("", "") => "default",
        ("", d) => d,
        (s, _) => s,
    };
    if ns.len() > 63
        || ns.starts_with('-')
        || ns.ends_with('-')
        || !ns
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
    {
        return Err("Specify a single valid Kubernetes namespace".into());
    }
    Ok(ns)
}

fn docker_metrics(containers: &[DockerContainerInfo]) -> Value {
    let mut states = std::collections::BTreeMap::new();
    let mut sample = vec![];
    let mut flagged = 0;
    for c in containers {
        *states.entry(&c.state).or_insert(0usize) += 1;
        if matches!(c.state.as_str(), "restarting" | "dead")
            || c.status.to_ascii_lowercase().contains("(unhealthy)")
        {
            flagged += 1;
            if sample.len() < SAMPLE_LIMIT {
                sample
                    .push(json!({"id":c.short_id,"name":c.name,"state":c.state,"status":c.status}));
            }
        }
    }
    json!({"total":containers.len(),"states":states,"needsAttention":flagged,"sample":sample,"truncated":flagged>sample.len()})
}

fn pod_metrics(ns: &str, pods: &[K8sPodInfo]) -> Value {
    let mut states = std::collections::BTreeMap::new();
    let mut sample = vec![];
    let mut not_ready = 0;
    let mut restarts = 0i64;
    for pod in pods {
        *states.entry(&pod.status).or_insert(0usize) += 1;
        restarts += i64::from(pod.restarts);
        if matches!(pod.status.as_str(), "Succeeded" | "Completed") {
            continue;
        }
        let ready = pod
            .ready
            .split_once('/')
            .is_some_and(|(a, b)| a == b && b != "0" && !b.is_empty());
        if pod.status == "Running" && ready {
            continue;
        }
        not_ready += 1;
        if sample.len() < SAMPLE_LIMIT {
            let reasons: Vec<_> = pod
                .containers
                .iter()
                .filter(|c| !c.ready && !c.reason.is_empty() && c.reason != "Completed")
                .take(4)
                .map(|c| json!({"container":c.name,"reason":c.reason}))
                .collect();
            sample.push(json!({"name":pod.name,"phaseOrReason":pod.status,"ready":pod.ready,"restarts":pod.restarts,"reasons":reasons}));
        }
    }
    json!({"namespace":ns,"total":pods.len(),"states":states,"restarts":restarts,"notReady":not_ready,"sample":sample,"truncated":not_ready>sample.len()})
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn partial_unix_snapshot_keeps_zero_and_omits_missing_values() {
        let metrics = unix_metrics(
            "cores 4\nload1 0\nMemAvailable: 256\nrootUsedPct 97%\nrootInodeUsedPct -\n",
        )
        .unwrap();
        assert_eq!(metrics["cores"], 4.0);
        assert_eq!(metrics["load1"], 0.0);
        assert_eq!(metrics["memoryAvailableKiB"], 256.0);
        assert_eq!(metrics["rootUsedPct"], 97.0);
        assert!(metrics.get("rootInodeUsedPct").is_none());
        assert!(unix_metrics("unexpected output").is_err());
    }

    #[test]
    fn redis_info_does_not_merge_nodes_or_dump_raw_configuration() {
        let info = redis::Value::BulkString(b"redis_version:7.2\r\nconfig_file:/private/redis.conf\r\nkeyspace_hits:23\r\nredis_version:7.4\r\nkeyspace_hits:0\r\n".to_vec());
        let nodes = redis_metrics(&info).unwrap();
        assert_eq!(nodes.len(), 2);
        assert_eq!(nodes[0]["keyspace_hits"], 23);
        assert_eq!(nodes[1]["keyspace_hits"], 0);
        assert!(nodes[0].get("config_file").is_none());
        assert!(redis_metrics(&redis::Value::Nil).is_err());
    }

    #[test]
    fn mongo_exposes_only_numeric_counters() {
        let info = json!({"connections":{"current":0,"available":34},"mem":{"resident":68},"host":"internal","repl":{"hosts":["private"]}});
        assert_eq!(
            mongo_metrics(&info).unwrap(),
            json!({"connections":0,"availableConnections":34,"residentMiB":68})
        );
        assert!(mongo_metrics(&json!({"ok":1})).is_err());
    }

    #[test]
    fn docker_snapshot_separates_stopped_from_unhealthy_and_caps_samples() {
        let mut rows = vec![
            DockerContainerInfo {
                state: "restarting".into(),
                ..Default::default()
            };
            16
        ];
        rows.push(DockerContainerInfo {
            state: "running".into(),
            status: "Up 3h (unhealthy)".into(),
            ..Default::default()
        });
        rows.push(DockerContainerInfo {
            state: "exited".into(),
            ..Default::default()
        });
        let result = docker_metrics(&rows);
        assert_eq!(result["total"], 18);
        assert_eq!(result["needsAttention"], 17);
        assert_eq!(result["sample"].as_array().unwrap().len(), SAMPLE_LIMIT);
        assert_eq!(result["truncated"], true);
    }

    #[test]
    fn pod_readiness_uses_container_counts_and_namespace_scope() {
        assert_eq!(namespace("", "prod").unwrap(), "prod");
        assert_eq!(namespace("", "").unwrap(), "default");
        assert!(namespace("_all", "prod").is_err());
        assert!(namespace("dev/test", "prod").is_err());
        let pods = [
            K8sPodInfo {
                status: "Running".into(),
                ready: "1/2".into(),
                restarts: 4,
                ..Default::default()
            },
            K8sPodInfo {
                status: "Running".into(),
                ready: "2/2".into(),
                ..Default::default()
            },
            K8sPodInfo {
                status: "Succeeded".into(),
                ready: "0/1".into(),
                ..Default::default()
            },
        ];
        let ret = pod_metrics("prod", &pods);
        assert_eq!(ret["notReady"], 1);
        assert_eq!(ret["restarts"], 4);
        assert_eq!(ret["states"]["Running"], 2);
    }
}
