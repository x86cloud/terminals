use crate::agent::types::StepNode;
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct KnowledgeCitation {
    pub note_id: String,
    pub title: String,
    #[serde(default)]
    pub summary: String,
    #[serde(default)]
    pub match_type: String, // "auto" | "tool"
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct KnowledgeSourceRef {
    pub session_id: String,
    #[serde(default)]
    pub session_title: String,
    #[serde(default)]
    pub message_ids: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentSessionRecord {
    pub id: String,
    pub title: String,
    pub model_id: String,
    #[serde(default)]
    pub mode: String,
    pub web_search: bool,
    pub use_knowledge: bool,
    #[serde(default)]
    pub workspace_dir: String,
    pub created_at: i64,
    pub updated_at: i64,
    pub message_count: usize,
    pub preview: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentMessageRecord {
    pub id: String,
    pub session_id: String,
    pub role: String, // "user" | "assistant"
    pub content: String,
    #[serde(default)]
    pub reasoning_content: String,
    #[serde(default)]
    pub steps: Vec<StepNode>,
    #[serde(default)]
    pub citations: Vec<KnowledgeCitation>,
    #[serde(default)]
    pub images: Vec<String>,
    pub created_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct KnowledgeNote {
    pub id: String,
    pub title: String,
    #[serde(default)]
    pub summary: String,
    #[serde(default)]
    pub tags: Vec<String>,
    pub content: String,
    #[serde(default)]
    pub source_type: String, // "distill" | "import" | "manual"
    #[serde(default)]
    pub source_refs: Vec<KnowledgeSourceRef>,
    #[serde(default)]
    pub file_path: String,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct KnowledgeSearchHit {
    pub id: String,
    pub title: String,
    pub summary: String,
    pub tags: Vec<String>,
    pub excerpt: String,
    pub score: f64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct DistillDraft {
    pub title: String,
    pub tags: Vec<String>,
    pub summary: String,
    pub content: String,
    pub source_refs: Vec<KnowledgeSourceRef>,
}
