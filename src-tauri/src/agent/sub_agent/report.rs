use crate::agent::types::{StepNode, SubAgentReport};
use std::collections::HashSet;

fn bounded(s: &str, max: usize) -> String {
    let s = s.trim();
    match s.char_indices().nth(max) {
        Some((end, _)) => format!("{}…", &s[..end]),
        None => s.to_owned(),
    }
}

fn parse(raw: &str) -> Option<SubAgentReport> {
    let start = raw.find('{')?;
    let end = raw.rfind('}')?;
    let mut report: SubAgentReport = serde_json::from_str(raw.get(start..=end)?).ok()?;
    report.status = report.status.trim().to_ascii_lowercase();
    if !matches!(report.status.as_str(), "success" | "partial" | "failed")
        || report.summary.trim().is_empty()
    {
        return None;
    }
    report.summary = bounded(&report.summary, 320);
    report.key_output = bounded(&report.key_output, 1800);
    report.conclusion = bounded(&report.conclusion, 800);
    Some(report)
}

// Keep raw arguments (which can contain credentials, documents or YAML) out of the
// parent model's command history. The full steps stay in the target's own timeline.
fn action_label(step: &StepNode) -> String {
    let tool = step.data["tool"].as_str().unwrap_or(&step.kind);
    let args = &step.data["args"];
    let action = args["action"]
        .as_str()
        .or_else(|| args["operation"].as_str())
        .or_else(|| {
            args["command"]
                .as_str()
                .or_else(|| args["sql"].as_str())
                .or_else(|| step.data["command"].as_str())?
                .split_whitespace()
                .next()
        });
    match action.filter(|s| {
        !s.is_empty() && s.len() <= 32 && s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_')
    }) {
        Some(verb) => format!("{} {}", tool, verb),
        None => tool.to_owned(),
    }
}

pub(super) fn from_run(raw: &str, steps: &[StepNode]) -> SubAgentReport {
    // The approval gate records non-read actions (including auto-approved changes).
    let guarded: HashSet<_> = steps
        .iter()
        .filter(|s| {
            s.kind == "approval" && matches!(s.data["risk"].as_str(), Some("modify" | "danger"))
        })
        .filter_map(|s| s.data["stepId"].as_str())
        .collect();
    let mut unresolved_change = false;
    let mut latest_change = 0;
    let mut latest_read = 0;
    let mut commands = Vec::new();
    let mut attempts = 0;
    for s in steps
        .iter()
        .filter(|s| matches!(s.kind.as_str(), "exec" | "tool"))
    {
        attempts += 1;
        if s.status != "completed" || s.data["exitCode"].as_i64().unwrap_or(0) != 0 {
            unresolved_change |= guarded.contains(s.id.as_str());
            continue;
        }
        let turn = s.data["turn"].as_u64().unwrap_or(0);
        if guarded.contains(s.id.as_str()) {
            latest_change = latest_change.max(turn);
        } else {
            latest_read = latest_read.max(turn);
        }
        commands.push(action_label(s));
    }

    let mut report = parse(raw).unwrap_or_else(|| SubAgentReport {
        status: if commands.is_empty() {
            "failed"
        } else {
            "partial"
        }
        .into(),
        summary: "未取得有效结构化报告，请核对执行记录。".into(),
        commands: Vec::new(),
        key_output: String::new(),
        conclusion: bounded(raw, 600),
    });
    let issue = if attempts > 0 && commands.is_empty() && report.status != "failed" {
        Some(("failed", "本轮没有成功的工具调用，请核对错误或审批结果。"))
    } else if report.status == "success" && commands.is_empty() {
        Some(("partial", "本轮无工具观测，无法确认目标现状。"))
    } else if report.status == "success" && unresolved_change {
        Some((
            "partial",
            "有变更被拒绝或执行失败，请核对未完成项和实际状态。",
        ))
    } else if report.status == "success" && latest_change > 0 && latest_read <= latest_change {
        Some((
            "partial",
            "变更后缺少独立的只读复核，请先核实实际状态，避免重复写入。",
        ))
    } else if report.status == "success" && report.key_output.is_empty() {
        Some(("partial", "报告缺少关键观测，请核对工具结果。"))
    } else {
        None
    };
    if let Some((status, note)) = issue {
        if commands.is_empty() {
            report.key_output.clear();
            report.conclusion.clear();
        }
        report.status = status.into();
        report.summary = note.into();
    }
    commands.drain(..commands.len().saturating_sub(16));
    report.commands = commands;
    report
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    const SUCCESS: &str = r#"{"status":"success","summary":"已检查","keyOutput":"ready=2/2","commands":["invented"]}"#;

    fn step(id: &str, kind: &str, data: serde_json::Value) -> StepNode {
        serde_json::from_value(json!({
            "id":id, "runId":"sub", "agentId":"test", "kind":kind,
            "title":"test", "status":"completed", "data":data,
        }))
        .unwrap()
    }

    #[test]
    fn evidence_is_required_and_nonzero_exit_is_not_success() {
        assert_eq!(from_run(SUCCESS, &[]).status, "partial");
        let mut cmd = step("1", "exec", json!({"tool":"ssh_exec","exitCode":1}));
        assert_eq!(from_run(SUCCESS, &[cmd.clone()]).status, "failed");
        cmd.status = "failed".into();
        assert_eq!(from_run("malformed", &[cmd]).status, "failed");
        let denied = step("2", "approval", json!({"decision":"deny"}));
        assert_ne!(from_run(SUCCESS, &[denied]).status, "success");
    }

    #[test]
    fn report_uses_observed_actions_and_requires_later_read_after_change() {
        let mut steps = vec![
            step("a", "approval", json!({"stepId":"w","risk":"modify"})),
            step(
                "w",
                "tool",
                json!({"tool":"k8s_yaml","args":{"action":"apply","yaml_content":"secret"},"turn":1}),
            ),
            step(
                "r",
                "tool",
                json!({"tool":"k8s_cli","args":{"action":"pods"},"turn":1}),
            ),
        ];
        assert_eq!(from_run(SUCCESS, &steps).status, "partial");
        steps[2].data["turn"] = json!(2);
        let report = from_run(&format!("```json\n{SUCCESS}\n```"), &steps);
        assert_eq!(report.status, "success");
        assert_eq!(report.commands, ["k8s_yaml apply", "k8s_cli pods"]);
        assert_eq!(from_run("", &steps).status, "partial");
        assert_eq!(
            from_run(r#"{"status":"success","summary":"ok"}"#, &steps).status,
            "partial"
        );
        assert_eq!(
            from_run(&SUCCESS.replace("success", "bogus"), &steps).status,
            "partial"
        );
        assert_eq!(
            from_run(&SUCCESS.replace("success", "failed"), &steps).status,
            "failed"
        );
    }

    #[test]
    fn denied_change_cannot_be_hidden_by_successful_inspection() {
        let mut denied = step("w", "tool", json!({"tool":"redis_command","turn":2}));
        denied.status = "failed".into();
        let steps = [
            step(
                "r",
                "tool",
                json!({"tool":"redis_command","args":{"command":"TTL key"},"turn":1}),
            ),
            step(
                "a",
                "approval",
                json!({"stepId":"w","risk":"danger","decision":"deny"}),
            ),
            denied,
        ];
        let report = from_run(SUCCESS, &steps);
        assert_eq!(report.status, "partial");
        assert_eq!(report.commands, ["redis_command TTL"]);
    }

    #[test]
    fn all_targets_produce_bounded_valid_reports() {
        for tool in [
            "mysql_sql",
            "postgres_sql",
            "redis_command",
            "mongo_query",
            "docker_cli",
            "k8s_cli",
            "ssh_exec",
        ] {
            let call = step("r", "tool", json!({"tool":tool,"turn":1}));
            let report = from_run(&SUCCESS.replace("已检查", &"检".repeat(20000)), &[call]);
            assert_eq!(report.status, "success");
            assert!(report.summary.chars().count() <= 321);
            assert_eq!(report.commands, [tool]);
        }
    }
}
