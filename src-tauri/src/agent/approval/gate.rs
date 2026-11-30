use super::{request_main_agent_approval, RiskLevel};
use crate::agent::model::ModelProfile;
use crate::agent::tool::ToolCtx;
use crate::agent::types::{emit_agent_event, ApprovalDecision, StepNode};
use crate::agent::AgentRuntime;
use serde_json::{json, Value};
use std::time::Instant;
use tauri::AppHandle;
use uuid::Uuid;

/// RAII guard ensuring `set_agent_awaiting_approval(..., false)` always runs
/// even on cancellation, error, or early return.
struct AwaitingApprovalGuard<'a> {
    runtime: &'a AgentRuntime,
    app: Option<&'a AppHandle>,
    conversation_id: &'a str,
    run_id: &'a str,
    agent_id: &'a str,
}

impl Drop for AwaitingApprovalGuard<'_> {
    fn drop(&mut self) {
        self.runtime.set_agent_awaiting_approval(
            self.app,
            self.conversation_id,
            self.run_id,
            self.agent_id,
            false,
        );
    }
}

pub(crate) struct GuardedAction<'a> {
    pub kind: &'a str,
    pub action_label: &'a str,
    pub risk: RiskLevel,
    pub session_key: &'a str,
    pub prefix: &'a str,
    pub cmd_display: &'a str,
    pub file_path: &'a str,
    pub preview: Option<&'a str>,
    pub reason: &'a str,
    pub verifier_reason: Option<String>,
    pub allow_verifier: bool,
    pub allow_whitelist: bool,
    pub can_always_allow: bool,
    pub write_mode: Option<&'a str>,
    pub existed: Option<bool>,
    pub bytes: Option<usize>,
    pub preview_truncated: Option<bool>,
    pub deny_error: String,
}

fn build_step_data(
    approval_id: &str,
    ctx: &ToolCtx,
    spec: &GuardedAction<'_>,
    main_verdict: Option<&str>,
    can_always: Option<bool>,
    decision: Option<&str>,
    by: Option<&str>,
) -> Value {
    let mut obj = json!({
        "approvalId": approval_id,
        "stepId": ctx.step_id,
        "kind": spec.kind,
        "command": spec.cmd_display,
        "filePath": spec.file_path,
        "preview": spec.preview,
        "risk": spec.risk.as_str(),
        "reason": spec.reason,
    });
    let map = obj.as_object_mut().unwrap();
    if let Some(m) = spec.write_mode {
        map.insert("writeMode".into(), json!(m));
    }
    if let Some(ex) = spec.existed {
        map.insert("existed".into(), json!(ex));
    }
    if let Some(b) = spec.bytes {
        map.insert("bytes".into(), json!(b));
    }
    if let Some(pt) = spec.preview_truncated {
        map.insert("previewTruncated".into(), json!(pt));
    }
    if let Some(mv) = main_verdict {
        map.insert("mainVerdict".into(), json!(mv));
    }
    if let Some(ca) = can_always {
        map.insert("canAlwaysAllow".into(), json!(ca));
    }
    if let Some(d) = decision {
        map.insert("decision".into(), json!(d));
    }
    if let Some(b) = by {
        map.insert("by".into(), json!(b));
    }
    obj
}

fn record_approval_step(
    ctx: &ToolCtx,
    approval_id: &str,
    title: String,
    status: &str,
    data: Value,
    duration_ms: u64,
) {
    ctx.collector.upsert(
        &ctx.run_id,
        StepNode {
            id: approval_id.to_string(),
            run_id: ctx.run_id.clone(),
            parent_run_id: ctx.parent_run_id.clone(),
            agent_id: ctx.agent_id.clone(),
            kind: "approval".to_string(),
            title,
            status: status.to_string(),
            data,
            duration_ms,
            children: Vec::new(),
        },
    );
}

fn emit_resolved(ctx: &ToolCtx, payload: Value) {
    emit_agent_event(
        ctx.app.as_ref(),
        &ctx.conversation_id,
        &ctx.run_id,
        ctx.parent_run_id.as_deref(),
        &ctx.agent_id,
        "approval_resolved",
        payload,
    );
}

pub(crate) async fn authorize_guarded_action(
    runtime: &AgentRuntime,
    main_profile: Option<&ModelProfile>,
    user_goal: &str,
    plan_summary: &str,
    ctx: &ToolCtx,
    spec: GuardedAction<'_>,
) -> Result<(), String> {
    if spec.risk == RiskLevel::Read {
        return Ok(());
    }

    let settings = runtime.get_settings();
    if spec.risk == RiskLevel::Danger && settings.ai_block_high_risk_commands {
        let approval_id = format!("appr_{}", Uuid::new_v4());
        let data = build_step_data(
            &approval_id,
            ctx,
            &spec,
            None,
            Some(false),
            Some("deny"),
            Some("policy"),
        );
        record_approval_step(
            ctx,
            &approval_id,
            format!("高危操作已被安全策略拦截: {}", spec.cmd_display),
            "failed",
            data,
            0,
        );
        emit_resolved(
            ctx,
            json!({
                "approvalId": approval_id,
                "stepId": ctx.step_id,
                "decision": "deny",
                "by": "policy",
            }),
        );
        return Err(format!(
            "高危操作已被安全策略拦截（ai_block_high_risk_commands）: {}",
            spec.cmd_display
        ));
    }

    if !settings.ai_enable_permission_guard {
        return Ok(());
    }

    let mut main_verdict_text: Option<String> = None;

    if spec.risk == RiskLevel::Modify {
        if spec.allow_whitelist
            && runtime.is_always_allowed(&ctx.conversation_id, spec.session_key, spec.prefix)
        {
            let approval_id = format!("appr_{}", Uuid::new_v4());
            let data = build_step_data(
                &approval_id,
                ctx,
                &spec,
                None,
                None,
                Some("always"),
                Some("whitelist"),
            );
            record_approval_step(
                ctx,
                &approval_id,
                format!(
                    "已自动放行{}（始终允许）: {}",
                    spec.action_label, spec.cmd_display
                ),
                "completed",
                data,
                0,
            );
            emit_resolved(
                ctx,
                json!({
                    "approvalId": approval_id,
                    "stepId": ctx.step_id,
                    "decision": "always",
                    "by": "whitelist",
                }),
            );
            return Ok(());
        }

        if spec.allow_verifier && settings.ai_enable_verifier {
            if let Some(profile) = main_profile {
                let start = Instant::now();
                let verdict_reason = spec.verifier_reason.as_deref().unwrap_or(spec.reason);
                let verdict = request_main_agent_approval(
                    profile,
                    user_goal,
                    plan_summary,
                    &ctx.agent_id,
                    spec.cmd_display,
                    verdict_reason,
                    spec.risk,
                    ctx,
                )
                .await;
                let elapsed_ms = start.elapsed().as_millis() as u64;

                if ctx.cancel.is_cancelled() {
                    return Err("任务已取消".to_string());
                }

                match verdict.decision.as_str() {
                    "approve" => {
                        let approval_id = format!("appr_{}", Uuid::new_v4());
                        let data = build_step_data(
                            &approval_id,
                            ctx,
                            &spec,
                            Some(&verdict.reason),
                            None,
                            Some("allow"),
                            Some("main"),
                        );
                        record_approval_step(
                            ctx,
                            &approval_id,
                            format!("主 Agent 已批准{}: {}", spec.action_label, spec.cmd_display),
                            "completed",
                            data,
                            elapsed_ms,
                        );
                        emit_resolved(
                            ctx,
                            json!({
                                "approvalId": approval_id,
                                "stepId": ctx.step_id,
                                "decision": "allow",
                                "by": "main",
                                "reason": verdict.reason,
                            }),
                        );
                        return Ok(());
                    }
                    "reject" => {
                        let approval_id = format!("appr_{}", Uuid::new_v4());
                        let data = build_step_data(
                            &approval_id,
                            ctx,
                            &spec,
                            Some(&verdict.reason),
                            None,
                            Some("deny"),
                            Some("main"),
                        );
                        record_approval_step(
                            ctx,
                            &approval_id,
                            format!("主 Agent 已拒绝{}: {}", spec.action_label, spec.cmd_display),
                            "failed",
                            data,
                            elapsed_ms,
                        );
                        emit_resolved(
                            ctx,
                            json!({
                                "approvalId": approval_id,
                                "stepId": ctx.step_id,
                                "decision": "deny",
                                "by": "main",
                                "reason": verdict.reason,
                            }),
                        );
                        return Err(format!("主 Agent 审批拒绝: {}", verdict.reason));
                    }
                    _ => {
                        main_verdict_text = Some(verdict.reason);
                    }
                }
            }
        }
    }

    if ctx.cancel.is_cancelled() {
        return Err("审批已取消".to_string());
    }

    let approval_id = format!("appr_{}", Uuid::new_v4());
    let can_always = spec.can_always_allow && spec.risk == RiskLevel::Modify;
    let rx = runtime.register_pending_approval(&approval_id, &ctx.conversation_id, &ctx.agent_id);
    runtime.set_agent_awaiting_approval(
        ctx.app.as_ref(),
        &ctx.conversation_id,
        &ctx.run_id,
        &ctx.agent_id,
        true,
    );
    let _guard = AwaitingApprovalGuard {
        runtime,
        app: ctx.app.as_ref(),
        conversation_id: &ctx.conversation_id,
        run_id: &ctx.run_id,
        agent_id: &ctx.agent_id,
    };

    let wait_data = build_step_data(
        &approval_id,
        ctx,
        &spec,
        main_verdict_text.as_deref(),
        Some(can_always),
        None,
        None,
    );
    record_approval_step(
        ctx,
        &approval_id,
        format!("待用户审批{}: {}", spec.action_label, spec.cmd_display),
        "waiting",
        wait_data.clone(),
        0,
    );
    emit_agent_event(
        ctx.app.as_ref(),
        &ctx.conversation_id,
        &ctx.run_id,
        ctx.parent_run_id.as_deref(),
        &ctx.agent_id,
        "approval_request",
        wait_data,
    );

    let wait_start = Instant::now();
    let user_decision = tokio::select! {
        _ = ctx.cancel.cancelled() => {
            runtime.remove_pending_approval(&approval_id);
            None
        }
        res = rx => {
            match res {
                Ok(d) => Some(d),
                Err(_) => {
                    runtime.remove_pending_approval(&approval_id);
                    return Err("等待审批通道被关闭（运行可能已被取消）".to_string());
                }
            }
        }
    };
    let wait_ms = wait_start.elapsed().as_millis() as u64;

    let Some(decision) = user_decision else {
        emit_resolved(
            ctx,
            json!({
                "approvalId": approval_id,
                "stepId": ctx.step_id,
                "decision": "deny",
                "by": "user",
                "cancelled": true,
            }),
        );
        return Err("审批已取消".to_string());
    };

    let (approved, dec_str) = match decision {
        ApprovalDecision::Allow => (true, "allow"),
        ApprovalDecision::Always => {
            if can_always {
                runtime.add_always_allow(&ctx.conversation_id, spec.session_key, spec.prefix);
            }
            (true, "always")
        }
        ApprovalDecision::Deny => (false, "deny"),
    };

    let resolved_data = build_step_data(
        &approval_id,
        ctx,
        &spec,
        main_verdict_text.as_deref(),
        Some(can_always),
        Some(dec_str),
        Some("user"),
    );
    record_approval_step(
        ctx,
        &approval_id,
        if approved {
            format!("用户已批准{}: {}", spec.action_label, spec.cmd_display)
        } else {
            format!("用户已拒绝{}: {}", spec.action_label, spec.cmd_display)
        },
        if approved { "completed" } else { "failed" },
        resolved_data,
        wait_ms,
    );
    emit_resolved(
        ctx,
        json!({
            "approvalId": approval_id,
            "stepId": ctx.step_id,
            "decision": dec_str,
            "by": "user",
        }),
    );

    if approved {
        Ok(())
    } else {
        Err(spec.deny_error)
    }
}
