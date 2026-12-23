use std::io::{BufReader, Cursor};
use std::sync::Arc;
use tokio_postgres_rustls::MakeRustlsConnect;

#[derive(Debug)]
struct PgNoCertVerifier;

impl rustls::client::danger::ServerCertVerifier for PgNoCertVerifier {
    fn verify_server_cert(
        &self,
        _end_entity: &rustls::pki_types::CertificateDer<'_>,
        _intermediates: &[rustls::pki_types::CertificateDer<'_>],
        _server_name: &rustls::pki_types::ServerName<'_>,
        _ocsp_response: &[u8],
        _now: rustls::pki_types::UnixTime,
    ) -> Result<rustls::client::danger::ServerCertVerified, rustls::Error> {
        Ok(rustls::client::danger::ServerCertVerified::assertion())
    }

    fn verify_tls12_signature(
        &self,
        _message: &[u8],
        _cert: &rustls::pki_types::CertificateDer<'_>,
        _dss: &rustls::DigitallySignedStruct,
    ) -> Result<rustls::client::danger::HandshakeSignatureValid, rustls::Error> {
        Ok(rustls::client::danger::HandshakeSignatureValid::assertion())
    }

    fn verify_tls13_signature(
        &self,
        _message: &[u8],
        _cert: &rustls::pki_types::CertificateDer<'_>,
        _dss: &rustls::DigitallySignedStruct,
    ) -> Result<rustls::client::danger::HandshakeSignatureValid, rustls::Error> {
        Ok(rustls::client::danger::HandshakeSignatureValid::assertion())
    }

    fn supported_verify_schemes(&self) -> Vec<rustls::SignatureScheme> {
        rustls::crypto::ring::default_provider()
            .signature_verification_algorithms
            .supported_schemes()
    }
}

fn read_ca_pem_bytes(ca_input: &str) -> Result<Vec<u8>, String> {
    let trimmed = ca_input.trim();
    if trimmed.is_empty() {
        return Ok(Vec::new());
    }
    if trimmed.contains("-----BEGIN CERTIFICATE-----") {
        return Ok(trimmed.as_bytes().to_vec());
    }
    std::fs::read(trimmed).map_err(|e| format!("读取 PostgreSQL CA 证书文件失败: {}", e))
}

/// Build a rustls connector, optionally trusting a custom CA certificate (PEM text or file path).
pub(crate) fn build_rustls_connector_with_ca(
    verify_certs: bool,
    ca_cert_path_or_pem: Option<&str>,
) -> Result<MakeRustlsConnect, String> {
    let provider = Arc::new(rustls::crypto::ring::default_provider());
    let config = if verify_certs {
        let mut root_store = rustls::RootCertStore::empty();
        root_store.extend(webpki_roots::TLS_SERVER_ROOTS.iter().cloned());
        if let Some(raw_ca) = ca_cert_path_or_pem.filter(|s| !s.trim().is_empty()) {
            let ca_bytes = read_ca_pem_bytes(raw_ca)?;
            if !ca_bytes.is_empty() {
                let certs = rustls_pemfile::certs(&mut BufReader::new(Cursor::new(ca_bytes)))
                    .collect::<Result<Vec<_>, _>>()
                    .map_err(|e| format!("解析 PostgreSQL CA 证书失败: {}", e))?;
                if certs.is_empty() {
                    return Err("PostgreSQL CA 证书中未找到有效证书".to_string());
                }
                for cert in certs {
                    root_store
                        .add(cert)
                        .map_err(|e| format!("添加 PostgreSQL CA 证书失败: {}", e))?;
                }
            }
        }
        rustls::ClientConfig::builder_with_provider(provider)
            .with_safe_default_protocol_versions()
            .unwrap_or_else(|_| rustls::ClientConfig::builder())
            .with_root_certificates(root_store)
            .with_no_client_auth()
    } else {
        rustls::ClientConfig::builder_with_provider(provider)
            .with_safe_default_protocol_versions()
            .unwrap_or_else(|_| rustls::ClientConfig::builder())
            .dangerous()
            .with_custom_certificate_verifier(Arc::new(PgNoCertVerifier))
            .with_no_client_auth()
    };
    Ok(MakeRustlsConnect::new(config))
}

pub(crate) fn build_rustls_connector(verify_certs: bool) -> MakeRustlsConnect {
    build_rustls_connector_with_ca(verify_certs, None)
        .expect("default rustls connector without custom CA should succeed")
}
