#[cfg(test)]
pub(crate) mod der_builder {
    use aws_lc_rs::{
        rand::SystemRandom,
        signature::{
            ECDSA_P256_SHA256_ASN1_SIGNING, ECDSA_P384_SHA384_ASN1_SIGNING, EcdsaKeyPair, KeyPair,
        },
    };
    use base64::{Engine as _, engine::general_purpose::STANDARD};

    use crate::app_store::der::{APPLE_LEAF_MARKER_OID, APPLE_WWDR_INTERMEDIATE_OID};

    const OID_EC_PUBLIC_KEY: &[u8] = &[0x2A, 0x86, 0x48, 0xCE, 0x3D, 0x02, 0x01];
    const OID_PRIME256V1: &[u8] = &[0x2A, 0x86, 0x48, 0xCE, 0x3D, 0x03, 0x01, 0x07];
    const OID_SECP384R1: &[u8] = &[0x2B, 0x81, 0x04, 0x00, 0x22];
    const OID_ECDSA_SHA384: &[u8] = &[0x2A, 0x86, 0x48, 0xCE, 0x3D, 0x04, 0x03, 0x03];
    const OID_COMMON_NAME: &[u8] = &[0x55, 0x04, 0x03];
    const OID_BASIC_CONSTRAINTS: &[u8] = &[0x55, 0x1D, 0x13];

    pub(crate) fn tlv(tag: u8, body: &[u8]) -> Vec<u8> {
        let len = body.len();
        let mut out = Vec::with_capacity(1 + 5 + len);
        out.push(tag);
        if len < 0x80 {
            out.push(u8::try_from(len).unwrap());
        } else {
            let be = len.to_be_bytes();
            let start = be.iter().position(|&b| b != 0).unwrap();
            let slice = &be[start..];
            out.push(0x80 | u8::try_from(slice.len()).unwrap());
            out.extend_from_slice(slice);
        }
        out.extend_from_slice(body);
        out
    }

    fn concat(parts: &[&[u8]]) -> Vec<u8> {
        let mut out = Vec::new();
        for p in parts {
            out.extend_from_slice(p);
        }
        out
    }

    fn name_cn(cn: &str) -> Vec<u8> {
        let atv = tlv(
            0x30,
            &concat(&[&tlv(0x06, OID_COMMON_NAME), &tlv(0x0C, cn.as_bytes())]),
        );
        let rdn = tlv(0x31, &atv);
        tlv(0x30, &rdn)
    }

    fn generalized_time(s: &str) -> Vec<u8> {
        tlv(0x18, s.as_bytes())
    }

    fn spki_ec(curve_oid: &[u8], pub_bytes: &[u8]) -> Vec<u8> {
        let alg = tlv(
            0x30,
            &concat(&[&tlv(0x06, OID_EC_PUBLIC_KEY), &tlv(0x06, curve_oid)]),
        );
        let bit_str = tlv(0x03, &concat(&[&[0x00], pub_bytes]));
        tlv(0x30, &concat(&[&alg, &bit_str]))
    }

    fn ext_basic_constraints_ca() -> Vec<u8> {
        // BasicConstraints ::= SEQUENCE { cA BOOLEAN DEFAULT FALSE }
        let val = tlv(0x30, &tlv(0x01, &[0xFF]));
        tlv(
            0x30,
            &concat(&[
                &tlv(0x06, OID_BASIC_CONSTRAINTS),
                &tlv(0x01, &[0xFF]),
                &tlv(0x04, &val),
            ]),
        )
    }

    fn ext_marker(oid: &[u8]) -> Vec<u8> {
        // Apple marker extensions use an empty/NULL octet string value.
        tlv(0x30, &concat(&[&tlv(0x06, oid), &tlv(0x04, &[0x05, 0x00])]))
    }

    struct CertSpec<'a> {
        serial: u8,
        issuer_cn: &'a str,
        subject_cn: &'a str,
        not_before: &'a str,
        not_after: &'a str,
        subject_curve_oid: &'a [u8],
        subject_pub: &'a [u8],
        sig_alg_oid: &'a [u8],
        extensions: Vec<Vec<u8>>,
    }

    fn sign_cert(spec: &CertSpec<'_>, issuer_key: &EcdsaKeyPair, rng: &SystemRandom) -> Vec<u8> {
        let version = tlv(0xA0, &tlv(0x02, &[0x02])); // v3
        let serial = tlv(0x02, &[spec.serial]);
        let sig_alg = tlv(0x30, &tlv(0x06, spec.sig_alg_oid));
        let issuer = name_cn(spec.issuer_cn);
        let validity = tlv(
            0x30,
            &concat(&[
                &generalized_time(spec.not_before),
                &generalized_time(spec.not_after),
            ]),
        );
        let subject = name_cn(spec.subject_cn);
        let spki = spki_ec(spec.subject_curve_oid, spec.subject_pub);

        let mut tbs_parts = vec![
            version,
            serial,
            sig_alg.clone(),
            issuer,
            validity,
            subject,
            spki,
        ];
        if !spec.extensions.is_empty() {
            let ext_refs: Vec<&[u8]> = spec.extensions.iter().map(Vec::as_slice).collect();
            let exts = tlv(0xA3, &tlv(0x30, &concat(&ext_refs)));
            tbs_parts.push(exts);
        }
        let tbs_refs: Vec<&[u8]> = tbs_parts.iter().map(Vec::as_slice).collect();
        let tbs = tlv(0x30, &concat(&tbs_refs));

        let sig = issuer_key.sign(rng, &tbs).unwrap();
        let sig_bits = tlv(0x03, &concat(&[&[0x00], sig.as_ref()]));
        tlv(0x30, &concat(&[&tbs, &sig_alg, &sig_bits]))
    }

    pub(crate) struct TestChain {
        pub root_der: Vec<u8>,
        pub intermediate_der: Vec<u8>,
        pub leaf_der: Vec<u8>,
        leaf_key: EcdsaKeyPair,
    }

    pub(crate) struct ChainOptions<'a> {
        pub include_intermediate_oid: bool,
        pub include_leaf_oid: bool,
        pub leaf_not_before: &'a str,
        pub leaf_not_after: &'a str,
    }

    impl Default for ChainOptions<'static> {
        fn default() -> Self {
            Self {
                include_intermediate_oid: true,
                include_leaf_oid: true,
                leaf_not_before: "20200101000000Z",
                leaf_not_after: "20400101000000Z",
            }
        }
    }

    impl TestChain {
        pub(crate) fn generate(opts: &ChainOptions<'_>) -> Self {
            let rng = SystemRandom::new();
            let root_pkcs8 =
                EcdsaKeyPair::generate_pkcs8(&ECDSA_P384_SHA384_ASN1_SIGNING, &rng).unwrap();
            let root_key =
                EcdsaKeyPair::from_pkcs8(&ECDSA_P384_SHA384_ASN1_SIGNING, root_pkcs8.as_ref())
                    .unwrap();

            let int_pkcs8 =
                EcdsaKeyPair::generate_pkcs8(&ECDSA_P384_SHA384_ASN1_SIGNING, &rng).unwrap();
            let int_key =
                EcdsaKeyPair::from_pkcs8(&ECDSA_P384_SHA384_ASN1_SIGNING, int_pkcs8.as_ref())
                    .unwrap();

            let leaf_pkcs8 =
                EcdsaKeyPair::generate_pkcs8(&ECDSA_P256_SHA256_ASN1_SIGNING, &rng).unwrap();
            let leaf_key =
                EcdsaKeyPair::from_pkcs8(&ECDSA_P256_SHA256_ASN1_SIGNING, leaf_pkcs8.as_ref())
                    .unwrap();

            let root_der = sign_cert(
                &CertSpec {
                    serial: 1,
                    issuer_cn: "Test Root CA",
                    subject_cn: "Test Root CA",
                    not_before: "20200101000000Z",
                    not_after: "20450101000000Z",
                    subject_curve_oid: OID_SECP384R1,
                    subject_pub: root_key.public_key().as_ref(),
                    sig_alg_oid: OID_ECDSA_SHA384,
                    extensions: vec![ext_basic_constraints_ca()],
                },
                &root_key,
                &rng,
            );

            let mut int_exts = vec![ext_basic_constraints_ca()];
            if opts.include_intermediate_oid {
                int_exts.push(ext_marker(APPLE_WWDR_INTERMEDIATE_OID));
            }
            let intermediate_der = sign_cert(
                &CertSpec {
                    serial: 2,
                    issuer_cn: "Test Root CA",
                    subject_cn: "Test WWDR Intermediate",
                    not_before: "20200101000000Z",
                    not_after: "20400101000000Z",
                    subject_curve_oid: OID_SECP384R1,
                    subject_pub: int_key.public_key().as_ref(),
                    sig_alg_oid: OID_ECDSA_SHA384,
                    extensions: int_exts,
                },
                &root_key,
                &rng,
            );

            let mut leaf_exts = Vec::new();
            if opts.include_leaf_oid {
                leaf_exts.push(ext_marker(APPLE_LEAF_MARKER_OID));
            }
            let leaf_der = sign_cert(
                &CertSpec {
                    serial: 3,
                    issuer_cn: "Test WWDR Intermediate",
                    subject_cn: "Test Receipt Signing Leaf",
                    not_before: opts.leaf_not_before,
                    not_after: opts.leaf_not_after,
                    subject_curve_oid: OID_PRIME256V1,
                    subject_pub: leaf_key.public_key().as_ref(),
                    sig_alg_oid: OID_ECDSA_SHA384,
                    extensions: leaf_exts,
                },
                &int_key,
                &rng,
            );

            Self {
                root_der,
                intermediate_der,
                leaf_der,
                leaf_key,
            }
        }

        pub(crate) fn sign_jws(&self, payload: &serde_json::Value) -> String {
            let header = serde_json::json!({
                "alg": "ES256",
                "x5c": [
                    STANDARD.encode(&self.leaf_der),
                    STANDARD.encode(&self.intermediate_der),
                    STANDARD.encode(&self.root_der),
                ]
            });
            self.sign_jws_with_header(&header, payload)
        }

        pub(crate) fn sign_jws_with_header(
            &self,
            header: &serde_json::Value,
            payload: &serde_json::Value,
        ) -> String {
            use base64::engine::general_purpose::URL_SAFE_NO_PAD;

            let header_b64 = URL_SAFE_NO_PAD.encode(serde_json::to_vec(header).unwrap());
            let payload_b64 = URL_SAFE_NO_PAD.encode(serde_json::to_vec(payload).unwrap());
            let signing_input = format!("{header_b64}.{payload_b64}");
            let rng = SystemRandom::new();
            let asn1_sig = self.leaf_key.sign(&rng, signing_input.as_bytes()).unwrap();
            let raw_sig = asn1_sig_to_raw_64(asn1_sig.as_ref());
            let sig_b64 = URL_SAFE_NO_PAD.encode(raw_sig);
            format!("{signing_input}.{sig_b64}")
        }
    }

    fn asn1_sig_to_raw_64(der: &[u8]) -> [u8; 64] {
        // Minimal reader for SEQUENCE { INTEGER r, INTEGER s } with short lengths (< 128).
        assert_eq!(der[0], 0x30);
        let seq_len = usize::from(der[1]);
        let seq = &der[2..2 + seq_len];
        assert_eq!(seq[0], 0x02);
        let r_len = usize::from(seq[1]);
        let r = &seq[2..2 + r_len];
        let rest = &seq[2 + r_len..];
        assert_eq!(rest[0], 0x02);
        let s_len = usize::from(rest[1]);
        let s = &rest[2..2 + s_len];

        let mut out = [0_u8; 64];
        copy_trimmed_be(&mut out[..32], r);
        copy_trimmed_be(&mut out[32..], s);
        out
    }

    fn copy_trimmed_be(dest: &mut [u8], src: &[u8]) {
        let trimmed = src.strip_prefix(&[0x00]).unwrap_or(src);
        let offset = dest.len() - trimmed.len();
        dest[offset..].copy_from_slice(trimmed);
    }
}
