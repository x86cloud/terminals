use super::gate::{authorize_guarded_action, GuardedAction};
use super::RiskLevel;
use crate::agent::model::ModelProfile;
use crate::agent::tool::ToolCtx;
use crate::agent::AgentRuntime;
use regex::RegexSet;
use std::sync::OnceLock;

fn danger_patterns() -> &'static RegexSet {
    static PATS: OnceLock<RegexSet> = OnceLock::new();
    PATS.get_or_init(|| {
        RegexSet::new([
            r"(?i)\brm\s+[^\n]*(-[a-zA-Z]*r[a-zA-Z]*\s+-[a-zA-Z]*f|-[a-zA-Z]*f[a-zA-Z]*\s+-[a-zA-Z]*r|-[a-zA-Z]*r[a-zA-Z]*f|-[a-zA-Z]*f[a-zA-Z]*r|--recursive\s+--force|--force\s+--recursive)\b[^\n]*(\s(/|\*|~|\$HOME)(\s|$)|/\S*)",
            r"(?i)\brm\s+-rf\s+/\S*",
            r"(?i)\|\s*(ba|z|da)?sh\b",
            r"(?i)\bfind\b[^\n]*\s-delete\b",
            r"(?i)\b(mkfs(\.[a-z0-9]+)?|fdisk|parted|wipefs)\b",
            r"(?i)\bdd\s+[^\n]*\bof=/dev/",
            r"(?i)\b(shutdown|reboot|halt|poweroff|init\s+[06])\b",
            r":\(\)\s*\{\s*:\s*\|\s*:\s*&\s*\}\s*;",
            r"(?i)>\s*/dev/(sd|hd|nvme|vd|xvd)",
            r"(?i)\bchmod\s+(-R\s+)?777\s+/(\s|$)",
            r"(?i)\biptables\s+(-F|--flush)\b",
            r"(?i)\b(userdel|groupdel)\b",
            r"(?i)\bdrop\s+(database|schema)\b",
        ])
        .expect("valid danger regex set")
    })
}

fn modify_patterns() -> &'static RegexSet {
    static PATS: OnceLock<RegexSet> = OnceLock::new();
    PATS.get_or_init(|| {
        RegexSet::new([
            r"(?i)\bsystemctl\s+(start|stop|restart|reload|enable|disable|mask|unmask|daemon-reload)\b",
            r"(?i)\bservice\s+\S+\s+(start|stop|restart|reload)\b",
            r"(?i)\b(apt|apt-get|yum|dnf|apk|pacman|zypper|pip|pip3|npm|pnpm)\s+(install|remove|purge|uninstall|upgrade|update)\b",
            r"(?i)\b(kill|pkill|killall)\b",
            r"(?i)\b(mv|cp|rm|rmdir|mkdir|touch|ln|chmod|chown|chgrp|truncate)\b",
            r"(?i)\bsed\s+[^\n]*-i",
            r"(?i)\btee\b",
            r"(?i)\bdocker\s+(rm|rmi|stop|kill|restart|run|exec|prune|compose\s+(up|down|restart|stop))\b",
            r"(?i)\bkubectl\s+(apply|delete|patch|edit|scale|rollout\s+restart)\b",
            r"(?i)\b(crontab\s+-[er]|ufw\s+|firewall-cmd\s+)\b",
            r"(?i)\b(useradd|usermod|groupadd|passwd)\b",
            r"(?i)\b(python[23]?|perl|ruby)\s+-[ce]\b",
            r"(?i)\bnode\s+-e\b",
            r"(?i)\bgit\s+(reset\s+--hard|clean\b|push\s+.*(-f|--force)|checkout\s+--)",
            r"(?i)\bsysctl\s+-w\b",
            r"(?i)\btar\s+[^\n]*-[a-zA-Z]*x",
        ])
        .expect("valid modify regex set")
    })
}

fn has_file_redirection(cmd: &str) -> bool {
    let stripped = cmd
        .replace("2>/dev/null", "")
        .replace("2>&1", "")
        .replace("1>/dev/null", "")
        .replace(">/dev/null", "");
    stripped.contains('>')
}

/// Splits a shell command into sub-commands on `;`, `&&`, `||`, `|`, `\n`,
/// and extracts `$(...)` / backtick sub-expressions while respecting quotes.
fn split_shell_subcommands(cmd: &str) -> Vec<String> {
    let mut parts = Vec::new();
    let mut cur = String::new();
    let chars: Vec<char> = cmd.chars().collect();
    let mut i = 0;
    let mut in_single = false;
    let mut in_double = false;
    let mut escaped = false;

    while i < chars.len() {
        let ch = chars[i];
        if escaped {
            cur.push(ch);
            escaped = false;
            i += 1;
            continue;
        }
        if ch == '\\' && !in_single {
            escaped = true;
            cur.push(ch);
            i += 1;
            continue;
        }
        if ch == '\'' && !in_double {
            in_single = !in_single;
            cur.push(ch);
            i += 1;
            continue;
        }
        if ch == '"' && !in_single {
            in_double = !in_double;
            cur.push(ch);
            i += 1;
            continue;
        }
        if !in_single {
            if ch == '$' && i + 1 < chars.len() && chars[i + 1] == '(' {
                let mut depth = 1usize;
                let mut j = i + 2;
                let mut inner = String::new();
                while j < chars.len() && depth > 0 {
                    if chars[j] == '(' {
                        depth += 1;
                    } else if chars[j] == ')' {
                        depth -= 1;
                        if depth == 0 {
                            break;
                        }
                    }
                    inner.push(chars[j]);
                    j += 1;
                }
                if !inner.trim().is_empty() {
                    parts.extend(split_shell_subcommands(&inner));
                }
                cur.push(' ');
                i = j + 1;
                continue;
            }
            if ch == '`' {
                let mut j = i + 1;
                let mut inner = String::new();
                while j < chars.len() && chars[j] != '`' {
                    inner.push(chars[j]);
                    j += 1;
                }
                if !inner.trim().is_empty() {
                    parts.extend(split_shell_subcommands(&inner));
                }
                cur.push(' ');
                i = j + 1;
                continue;
            }
        }
        if !in_single && !in_double {
            let two = if i + 1 < chars.len() {
                Some((ch, chars[i + 1]))
            } else {
                None
            };
            if matches!(two, Some(('&', '&')) | Some(('|', '|'))) {
                let t = cur.trim().to_string();
                if !t.is_empty() {
                    parts.push(t);
                }
                cur.clear();
                i += 2;
                continue;
            }
            if ch == ';' || ch == '|' || ch == '\n' {
                let t = cur.trim().to_string();
                if !t.is_empty() {
                    parts.push(t);
                }
                cur.clear();
                i += 1;
                continue;
            }
        }
        cur.push(ch);
        i += 1;
    }
    let t = cur.trim().to_string();
    if !t.is_empty() {
        parts.push(t);
    }
    parts
}

fn is_compound_or_wrapper_command(cmd: &str) -> bool {
    let subs = split_shell_subcommands(cmd);
    if subs.len() > 1 {
        return true;
    }
    let trimmed = cmd.trim();
    if trimmed.contains("$(")
        || trimmed.contains('`')
        || trimmed.contains('\n')
        || trimmed.contains(';')
        || trimmed.contains("&&")
        || trimmed.contains("||")
        || trimmed.contains('|')
    {
        return true;
    }
    let tokens: Vec<String> = trimmed
        .split_whitespace()
        .take(3)
        .map(|s| s.to_ascii_lowercase())
        .collect();
    matches!(
        tokens.first().map(|s| s.as_str()),
        Some("sh" | "bash" | "zsh" | "dash" | "eval" | "exec")
    ) || (tokens.first().map(|s| s.as_str()) == Some("sudo")
        && matches!(
            tokens.get(1).map(|s| s.as_str()),
            Some("sh" | "bash" | "zsh" | "dash" | "eval")
        ))
}

fn classify_single_segment(segment: &str) -> RiskLevel {
    if danger_patterns().is_match(segment) {
        RiskLevel::Danger
    } else if modify_patterns().is_match(segment) || has_file_redirection(segment) {
        RiskLevel::Modify
    } else {
        RiskLevel::Read
    }
}

pub fn classify_command_risk(command: &str, risk_self: &str) -> RiskLevel {
    let self_risk = RiskLevel::from_self_str(risk_self);
    let mut rule_risk = classify_single_segment(command);
    for sub in split_shell_subcommands(command) {
        rule_risk = rule_risk.max(classify_single_segment(&sub));
    }
    self_risk.max(rule_risk)
}

/// Normalizes a command into its leading tokens for "Always allow" matching.
/// For multi-word CLI tools (`kubectl`, `oc`, `docker`, `podman`, `helm`), keeps the verb
/// and subcommand/resource kind (up to 3 tokens, stopping before flags) instead of blindly
/// truncating to 2 tokens (e.g. `docker compose up -d` -> `docker compose up`,
/// `kubectl delete pod foo` -> `kubectl delete pod`).
pub fn normalize_cmd_prefix(command: &str) -> String {
    let raw_tokens: Vec<String> = command
        .split_whitespace()
        .take(4)
        .map(|s| s.to_ascii_lowercase())
        .collect();
    if raw_tokens.is_empty() {
        return String::new();
    }
    let tool = raw_tokens[0].as_str();
    let keep_three = match (tool, raw_tokens.get(1).map(|s| s.as_str()), raw_tokens.get(2).map(|s| s.as_str())) {
        ("docker" | "podman", Some("compose" | "container" | "image" | "volume" | "network" | "system" | "stack" | "service" | "swarm" | "builder"), Some(third)) => {
            !third.starts_with('-')
        }
        ("kubectl" | "oc", Some("get" | "describe" | "delete" | "apply" | "patch" | "edit" | "scale" | "create" | "expose" | "label" | "annotate" | "taint" | "cordon" | "uncordon" | "drain" | "rollout" | "config" | "top"), Some(third)) => {
            !third.starts_with('-')
        }
        ("helm", Some("repo" | "plugin" | "registry" | "history" | "rollback"), Some(third)) => {
            !third.starts_with('-')
        }
        _ => false,
    };
    let take_n = if keep_three { 3 } else { 2 };
    let mut selected = Vec::with_capacity(take_n);
    for (idx, tok) in raw_tokens.into_iter().take(take_n).enumerate() {
        if idx > 0 && tok.starts_with('-') {
            break;
        }
        selected.push(tok);
    }
    selected.join(" ")
}

fn is_destructive_delete_cmd(command: &str) -> bool {
    static PATS: OnceLock<RegexSet> = OnceLock::new();
    let set = PATS.get_or_init(|| {
        RegexSet::new([
            r"(?i)\bkubectl\s+delete\b",
            r"(?i)\bhelm\s+uninstall\b",
            r"(?i)\b(docker|podman)\s+(rm|rmi|system\s+prune|volume\s+(rm|prune)|network\s+(rm|prune)|image\s+prune|container\s+(rm|prune)|compose\s+(down|rm))\b",
            r"(?i)\brm\b",
            r"(?i)\bfind\b[^\n]*\s-delete\b",
        ])
        .expect("valid destructive delete regex set")
    });
    set.is_match(command)
}

/// Two-level authorization gate for `ssh_exec`.
pub async fn authorize_ssh_command(
    runtime: &AgentRuntime,
    main_profile: &ModelProfile,
    user_goal: &str,
    plan_summary: &str,
    session_id: &str,
    command: &str,
    reason: &str,
    risk_self: &str,
    ctx: &ToolCtx,
) -> Result<(), String> {
    let risk = classify_command_risk(command, risk_self);
    let prefix = normalize_cmd_prefix(command);
    let compound = is_compound_or_wrapper_command(command);
    let allow_always = !compound && !is_destructive_delete_cmd(command);
    authorize_guarded_action(
        runtime,
        Some(main_profile),
        user_goal,
        plan_summary,
        ctx,
        GuardedAction {
            kind: "ssh_exec",
            action_label: "",
            risk,
            session_key: session_id,
            prefix: &prefix,
            cmd_display: command,
            file_path: "",
            preview: None,
            reason,
            verifier_reason: None,
            allow_verifier: true,
            allow_whitelist: allow_always,
            can_always_allow: allow_always,
            write_mode: None,
            existed: None,
            bytes: None,
            preview_truncated: None,
            deny_error: "用户拒绝执行该命令".to_string(),
        },
    )
    .await
}

/// Two-level authorization gate for `docker_exec`.
pub async fn authorize_docker_exec(
    runtime: &AgentRuntime,
    main_profile: &ModelProfile,
    user_goal: &str,
    plan_summary: &str,
    server_id: &str,
    container: &str,
    command: &str,
    reason: &str,
    risk_self: &str,
    ctx: &ToolCtx,
) -> Result<(), String> {
    let risk = classify_command_risk(command, risk_self);
    let prefix = normalize_cmd_prefix(command);
    let compound = is_compound_or_wrapper_command(command);
    let allow_always = !compound && !is_destructive_delete_cmd(command);
    let session_key = format!("docker:{}:{}", server_id, container);
    let cmd_display = format!("docker exec {} {}", container, command);
    authorize_guarded_action(
        runtime,
        Some(main_profile),
        user_goal,
        plan_summary,
        ctx,
        GuardedAction {
            kind: "docker_exec",
            action_label: "容器命令",
            risk,
            session_key: &session_key,
            prefix: &prefix,
            cmd_display: &cmd_display,
            file_path: container,
            preview: None,
            reason,
            verifier_reason: None,
            allow_verifier: true,
            allow_whitelist: allow_always,
            can_always_allow: allow_always,
            write_mode: None,
            existed: None,
            bytes: None,
            preview_truncated: None,
            deny_error: "用户拒绝执行该容器命令".to_string(),
        },
    )
    .await
}

/// Two-level authorization gate for `docker_compose` (`list` -> Read, `up` -> Modify, `down`/`restart` -> Danger).
pub async fn authorize_docker_compose(
    runtime: &AgentRuntime,
    main_profile: &ModelProfile,
    user_goal: &str,
    plan_summary: &str,
    server_id: &str,
    action: &str,
    project_name: &str,
    yaml_content: Option<&str>,
    reason: &str,
    ctx: &ToolCtx,
) -> Result<(), String> {
    if action == "list" {
        return Ok(());
    }
    let norm_project = project_name
        .trim()
        .replace('\\', "/")
        .trim_end_matches('/')
        .to_ascii_lowercase();
    let risk = if action == "up" {
        RiskLevel::Modify
    } else {
        RiskLevel::Danger
    };
    let session_key = format!("docker:compose:{}:{}", server_id, norm_project);
    let prefix = format!("compose {}", action);
    let cmd_display = format!("docker compose {} {}", action, project_name);
    let preview_short = yaml_content
        .map(|y| {
            let mut chars = y.chars();
            let head: String = chars.by_ref().take(300).collect();
            if chars.next().is_some() {
                format!("{}...", head)
            } else {
                head
            }
        })
        .unwrap_or_default();

    authorize_guarded_action(
        runtime,
        Some(main_profile),
        user_goal,
        plan_summary,
        ctx,
        GuardedAction {
            kind: "docker_compose",
            action_label: "Compose 部署",
            risk,
            session_key: &session_key,
            prefix: &prefix,
            cmd_display: &cmd_display,
            file_path: project_name,
            preview: yaml_content,
            reason,
            verifier_reason: Some(format!("{}\nYAML Preview:\n{}", reason, preview_short)),
            allow_verifier: true,
            allow_whitelist: false,
            can_always_allow: false,
            write_mode: None,
            existed: None,
            bytes: None,
            preview_truncated: None,
            deny_error: format!("用户拒绝执行 docker compose {} 操作", action),
        },
    )
    .await
}

/// Authorization gate for `k8s_exec`.
pub async fn authorize_k8s_exec(
    runtime: &AgentRuntime,
    main_profile: &ModelProfile,
    user_goal: &str,
    plan_summary: &str,
    server_id: &str,
    namespace: &str,
    pod: &str,
    command: &str,
    reason: &str,
    risk_self: &str,
    ctx: &ToolCtx,
) -> Result<(), String> {
    let risk = classify_command_risk(command, risk_self);
    let prefix = normalize_cmd_prefix(command);
    let compound = is_compound_or_wrapper_command(command);
    let allow_always = !compound && !is_destructive_delete_cmd(command);
    let session_key = format!("k8s:{}:{}:{}", server_id, namespace, pod);
    let cmd_display = format!("kubectl exec -n {} {} -- {}", namespace, pod, command);
    let file_path = format!("{}/{}", namespace, pod);
    authorize_guarded_action(
        runtime,
        Some(main_profile),
        user_goal,
        plan_summary,
        ctx,
        GuardedAction {
            kind: "k8s_exec",
            action_label: "Pod 执行",
            risk,
            session_key: &session_key,
            prefix: &prefix,
            cmd_display: &cmd_display,
            file_path: &file_path,
            preview: None,
            reason,
            verifier_reason: None,
            allow_verifier: true,
            allow_whitelist: allow_always,
            can_always_allow: allow_always,
            write_mode: None,
            existed: None,
            bytes: None,
            preview_truncated: None,
            deny_error: "用户拒绝执行该 Pod 命令".to_string(),
        },
    )
    .await
}

/// Authorization gate for `k8s_yaml` (`list` -> Read, `apply` -> Modify, `delete` -> Danger).
pub async fn authorize_k8s_yaml(
    runtime: &AgentRuntime,
    main_profile: &ModelProfile,
    user_goal: &str,
    plan_summary: &str,
    server_id: &str,
    action: &str,
    name: &str,
    namespace: &str,
    yaml_content: Option<&str>,
    reason: &str,
    ctx: &ToolCtx,
) -> Result<(), String> {
    let risk = match action {
        "list" => RiskLevel::Read,
        "apply" => RiskLevel::Modify,
        _ => RiskLevel::Danger,
    };
    let prefix = format!("k8s_yaml:{}", action);
    let session_key = format!("k8s:yaml:{}:{}", server_id, namespace);
    let cmd_display = format!("kubectl {} {} (ns: {})", action, name, namespace);
    let file_path = format!("{}/{}", namespace, name);
    authorize_guarded_action(
        runtime,
        Some(main_profile),
        user_goal,
        plan_summary,
        ctx,
        GuardedAction {
            kind: "k8s_yaml",
            action_label: "K8s YAML 操作",
            risk,
            session_key: &session_key,
            prefix: &prefix,
            cmd_display: &cmd_display,
            file_path: &file_path,
            preview: yaml_content,
            reason,
            verifier_reason: None,
            allow_verifier: true,
            allow_whitelist: false,
            can_always_allow: false,
            write_mode: None,
            existed: None,
            bytes: None,
            preview_truncated: None,
            deny_error: format!("用户拒绝执行 K8s YAML {} 操作", action),
        },
    )
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalize_prefix_keeps_multiword_subcommands() {
        assert_eq!(normalize_cmd_prefix("systemctl restart nginx"), "systemctl restart");
        assert_eq!(normalize_cmd_prefix("docker compose up -d"), "docker compose up");
        assert_eq!(normalize_cmd_prefix("docker compose down"), "docker compose down");
        assert_eq!(normalize_cmd_prefix("kubectl delete pod my-pod"), "kubectl delete pod");
        assert_eq!(normalize_cmd_prefix("kubectl apply -f deploy.yaml"), "kubectl apply");
        assert_eq!(normalize_cmd_prefix("docker rm container1"), "docker rm");
        assert_eq!(normalize_cmd_prefix("helm repo update"), "helm repo update");
        assert_eq!(normalize_cmd_prefix("helm uninstall my-rel"), "helm uninstall");
    }

    #[test]
    fn destructive_delete_commands_cannot_be_always_allowed() {
        assert!(is_destructive_delete_cmd("kubectl delete pod nginx"));
        assert!(is_destructive_delete_cmd("docker rm -f web"));
        assert!(is_destructive_delete_cmd("docker compose down"));
        assert!(is_destructive_delete_cmd("helm uninstall api"));
        assert!(!is_destructive_delete_cmd("kubectl get pods"));
        assert!(!is_destructive_delete_cmd("systemctl restart nginx"));
    }
}
