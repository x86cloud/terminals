pub mod db;
pub mod gate;
pub mod local_conn;
pub mod shell;

pub use db::*;
pub use local_conn::*;
pub use shell::*;

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub enum RiskLevel {
    Read = 0,
    Modify = 1,
    Danger = 2,
}

impl RiskLevel {
    pub fn as_str(&self) -> &'static str {
        match self {
            RiskLevel::Read => "read",
            RiskLevel::Modify => "modify",
            RiskLevel::Danger => "danger",
        }
    }

    pub fn from_self_str(s: &str) -> Self {
        match s.trim().to_ascii_lowercase().as_str() {
            "danger" | "dangerous" | "high" => RiskLevel::Danger,
            "modify" | "write" | "medium" => RiskLevel::Modify,
            _ => RiskLevel::Read,
        }
    }
}

pub(crate) fn merge_risk(computed: RiskLevel, risk_self: &str) -> RiskLevel {
    computed.max(RiskLevel::from_self_str(risk_self))
}

#[derive(Debug, Clone, serde::Deserialize)]
struct MainApprovalRaw {
    decision: String,
    #[serde(default)]
    reason: String,
}

#[derive(Debug, Clone)]
pub struct MainVerdict {
    pub decision: String, // "approve" | "reject" | "escalate"
    pub reason: String,
}

fn parse_main_verdict(raw: &str) -> MainVerdict {
    let trimmed = raw.trim();
    let cleaned = trimmed
        .strip_prefix("```json")
        .or_else(|| trimmed.strip_prefix("```"))
        .map(|s| s.trim())
        .and_then(|s| s.strip_suffix("```").map(|x| x.trim()))
        .unwrap_or(trimmed);

    let parse_obj = |s: &str| -> Option<MainVerdict> {
        let parsed = serde_json::from_str::<MainApprovalRaw>(s).ok()?;
        let dec = match parsed.decision.trim().to_ascii_lowercase().as_str() {
            "approve" => "approve",
            "reject" | "deny" => "reject",
            _ => "escalate",
        };
        Some(MainVerdict {
            decision: dec.to_string(),
            reason: parsed.reason,
        })
    };

    if let Some(v) = parse_obj(cleaned) {
        return v;
    }
    if let (Some(start), Some(end)) = (cleaned.find('{'), cleaned.rfind('}')) {
        if end > start {
            if let Some(v) = parse_obj(&cleaned[start..=end]) {
                return v;
            }
        }
    }
    MainVerdict {
        decision: "escalate".to_string(),
        reason: "主 Agent 审批结果格式无法确定，转交用户确认".to_string(),
    }
}

/// Standalone tool-free LLM call using the Main Agent's model & context (temperature 0.0)
/// to evaluate whether a modifying command from a sub-agent aligns with the user's goal and plan.
pub(crate) async fn request_main_agent_approval(
    profile: &crate::agent::model::ModelProfile,
    user_goal: &str,
    plan_summary: &str,
    agent_id: &str,
    command: &str,
    reason: &str,
    risk: RiskLevel,
    ctx: &crate::agent::tool::ToolCtx,
) -> MainVerdict {
    let sys = "你是多层 AI 运维系统中的【主 Agent 审批官】。\
        你的职责是审核底层子 Agent 提交的远端修改类操作，判断是否严格符合用户原始目标与当前计划，且不存在越权、误删、破坏生产稳定性的风险。\n\
        你必须只输出一个合法 JSON 对象，格式严格为：\n\
        {\"decision\": \"approve\" | \"reject\" | \"escalate\", \"reason\": \"简明中文理由\"}\n\
        判定准则：\n\
        - approve：明确在用户目标授权范围内、影响可控、命令参数准确；\n\
        - reject：与用户目标不符、命令有误或存在明显破坏风险；\n\
        - escalate：涉及生产服务中断、配置文件覆写、批量变更或你无法百分之百确认用户意图时，必须转交用户确认。";

    let user_msg = format!(
        "用户原始需求：{}\n当前任务计划：{}\n请求子 Agent：{}\n风险等级：{}\n待执行命令：{}\n子 Agent 申请理由：{}",
        user_goal,
        if plan_summary.trim().is_empty() { "（未制定显式清单）" } else { plan_summary },
        agent_id,
        risk.as_str(),
        command,
        reason
    );

    let mut verifier_profile = profile.clone();
    verifier_profile.temperature = 0.0;

    let msgs = vec![
        crate::agent::model::ChatMessage::system(sys),
        crate::agent::model::ChatMessage::user(user_msg),
    ];
    let mut in_think = false;
    match crate::agent::model::stream_chat_turn(
        &verifier_profile,
        &msgs,
        &[],
        &ctx.cancel,
        &mut in_think,
        |_| {},
        |_| {},
    )
    .await
    {
        Ok(out) => parse_main_verdict(&out.content),
        Err(_) => MainVerdict {
            decision: "escalate".to_string(),
            reason: "主 Agent 审批调用异常，转交用户确认".to_string(),
        },
    }
}
