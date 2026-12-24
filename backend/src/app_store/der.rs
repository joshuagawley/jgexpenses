use thiserror::Error;

/// Apple receipt/transaction signing leaf certificate marker OID: `1.2.840.113635.100.6.11.1`.
pub const APPLE_LEAF_MARKER_OID: &[u8] =
    &[0x2A, 0x86, 0x48, 0x86, 0xF7, 0x63, 0x64, 0x06, 0x0B, 0x01];

/// Apple Worldwide Developer Relations intermediate CA marker OID: `1.2.840.113635.100.6.2.1`.
pub const APPLE_WWDR_INTERMEDIATE_OID: &[u8] =
    &[0x2A, 0x86, 0x48, 0x86, 0xF7, 0x63, 0x64, 0x06, 0x02, 0x01];

const TAG_OID: u8 = 0x06;
const TAG_SEQUENCE: u8 = 0x30;
const TAG_INTEGER: u8 = 0x02;
const TAG_CTX_0: u8 = 0xA0;
const TAG_CTX_1: u8 = 0x81;
const TAG_CTX_2: u8 = 0x82;
const TAG_CTX_3: u8 = 0xA3;

#[derive(Debug, Error, PartialEq, Eq)]
pub enum DerError {
    #[error("unexpected end of DER input")]
    Truncated,
    #[error("invalid DER length encoding")]
    InvalidLength,
    #[error("unexpected DER tag: expected 0x{expected:02x}, got 0x{actual:02x}")]
    UnexpectedTag { expected: u8, actual: u8 },
    #[error("trailing bytes in DER structure")]
    TrailingBytes,
    #[error("invalid raw ECDSA P-256 signature length or zero component")]
    InvalidSignature,
}

#[derive(Clone, Copy)]
struct Tlv<'a> {
    tag: u8,
    value: &'a [u8],
}

fn read_tlv(input: &[u8]) -> Result<(Tlv<'_>, &[u8]), DerError> {
    let (&tag, rest) = input.split_first().ok_or(DerError::Truncated)?;
    let (len, after_len) = read_length(rest)?;
    let (value, remaining) = after_len.split_at_checked(len).ok_or(DerError::Truncated)?;
    Ok((Tlv { tag, value }, remaining))
}

fn read_length(input: &[u8]) -> Result<(usize, &[u8]), DerError> {
    let (&first, rest) = input.split_first().ok_or(DerError::Truncated)?;
    if first < 0x80 {
        return Ok((usize::from(first), rest));
    }
    let count = usize::from(first & 0x7F);
    if count == 0 || count > std::mem::size_of::<usize>() {
        return Err(DerError::InvalidLength);
    }
    let (len_bytes, remaining) = rest.split_at_checked(count).ok_or(DerError::Truncated)?;
    if len_bytes.first() == Some(&0) {
        return Err(DerError::InvalidLength);
    }
    let mut len: usize = 0;
    for &b in len_bytes {
        len = len
            .checked_shl(8)
            .and_then(|v| v.checked_add(usize::from(b)))
            .ok_or(DerError::InvalidLength)?;
    }
    if len < 0x80 {
        return Err(DerError::InvalidLength);
    }
    Ok((len, remaining))
}

fn expect_tag(input: &[u8], expected: u8) -> Result<(&[u8], &[u8]), DerError> {
    let (tlv, rest) = read_tlv(input)?;
    if tlv.tag != expected {
        return Err(DerError::UnexpectedTag {
            expected,
            actual: tlv.tag,
        });
    }
    Ok((tlv.value, rest))
}

fn skip_optional_tag(input: &[u8], tag: u8) -> Result<&[u8], DerError> {
    if input.first() == Some(&tag) {
        let (_, rest) = read_tlv(input)?;
        Ok(rest)
    } else {
        Ok(input)
    }
}

/// Parses an X.509 certificate strictly as ASN.1 DER and checks whether its v3 extensions
/// list contains an extension whose `extnID` matches `expected_oid_bytes`.
pub fn has_extension_oid(cert_der: &[u8], expected_oid_bytes: &[u8]) -> Result<bool, DerError> {
    let (cert_body, cert_rest) = expect_tag(cert_der, TAG_SEQUENCE)?;
    if !cert_rest.is_empty() {
        return Err(DerError::TrailingBytes);
    }
    let (tbs, _) = expect_tag(cert_body, TAG_SEQUENCE)?;

    let mut cur = skip_optional_tag(tbs, TAG_CTX_0)?; // version [0] EXPLICIT
    // serialNumber, signature, issuer, validity, subject, subjectPublicKeyInfo
    for _ in 0..6 {
        let expected = if cur.first() == Some(&TAG_INTEGER) {
            TAG_INTEGER
        } else {
            TAG_SEQUENCE
        };
        let (_, rest) = expect_tag(cur, expected)?;
        cur = rest;
    }
    cur = skip_optional_tag(cur, TAG_CTX_1)?; // issuerUniqueID [1] IMPLICIT
    cur = skip_optional_tag(cur, TAG_CTX_2)?; // subjectUniqueID [2] IMPLICIT
    if cur.first() != Some(&TAG_CTX_3) {
        return Ok(false);
    }
    let (ext_wrapper, _) = expect_tag(cur, TAG_CTX_3)?;
    let (extensions, ext_wrapper_rest) = expect_tag(ext_wrapper, TAG_SEQUENCE)?;
    if !ext_wrapper_rest.is_empty() {
        return Err(DerError::TrailingBytes);
    }

    let mut ext_cur = extensions;
    while !ext_cur.is_empty() {
        let (ext_seq, rest) = expect_tag(ext_cur, TAG_SEQUENCE)?;
        let (oid_bytes, _) = expect_tag(ext_seq, TAG_OID)?;
        if oid_bytes == expected_oid_bytes {
            return Ok(true);
        }
        ext_cur = rest;
    }
    Ok(false)
}

/// Converts a 64-byte IEEE P1363 raw ES256 signature (`r || s`) to ASN.1 DER.
pub fn ecdsa_p256_raw_to_der(raw_sig: &[u8]) -> Result<Vec<u8>, DerError> {
    if raw_sig.len() != 64 {
        return Err(DerError::InvalidSignature);
    }
    let (r_raw, s_raw) = raw_sig.split_at(32);
    let r = encode_unsigned_integer(r_raw)?;
    let s = encode_unsigned_integer(s_raw)?;
    let mut seq_body = Vec::with_capacity(r.len() + s.len());
    seq_body.extend_from_slice(&r);
    seq_body.extend_from_slice(&s);
    Ok(encode_tlv(TAG_SEQUENCE, &seq_body))
}

fn encode_unsigned_integer(raw: &[u8]) -> Result<Vec<u8>, DerError> {
    let first_nonzero = raw.iter().position(|&b| b != 0);
    let Some(start) = first_nonzero else {
        return Err(DerError::InvalidSignature);
    };
    let trimmed = &raw[start..];
    let needs_pad = trimmed.first().is_some_and(|&b| b & 0x80 != 0);
    let mut body = Vec::with_capacity(trimmed.len() + usize::from(needs_pad));
    if needs_pad {
        body.push(0x00);
    }
    body.extend_from_slice(trimmed);
    Ok(encode_tlv(TAG_INTEGER, &body))
}

fn encode_tlv(tag: u8, value: &[u8]) -> Vec<u8> {
    let len = value.len();
    let mut out = Vec::with_capacity(1 + 5 + len);
    out.push(tag);
    if len < 0x80 {
        // len < 128 fits in a single byte
        let len_u8 = u8::try_from(len).unwrap_or(0);
        out.push(len_u8);
    } else {
        let be = len.to_be_bytes();
        let start = be.iter().position(|&b| b != 0).unwrap_or(be.len() - 1);
        let len_bytes = &be[start..];
        let count = u8::try_from(len_bytes.len()).unwrap_or(0);
        out.push(0x80 | count);
        out.extend_from_slice(len_bytes);
    }
    out.extend_from_slice(value);
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn converts_raw_es256_signature_to_der_with_leading_zero_handling() {
        let mut raw = [0_u8; 64];
        raw[31] = 0x7F; // positive single byte
        raw[32] = 0x80; // MSB set -> requires leading 0x00 pad
        let der = ecdsa_p256_raw_to_der(&raw).unwrap();
        let (seq, rest) = expect_tag(&der, TAG_SEQUENCE).unwrap();
        assert_eq!(rest, [0_u8; 0]);
        let (r, after_r) = expect_tag(seq, TAG_INTEGER).unwrap();
        assert_eq!(r, &[0x7F]);
        let (s, after_s) = expect_tag(after_r, TAG_INTEGER).unwrap();
        assert_eq!(after_s, [0_u8; 0]);
        assert_eq!(s.len(), 33);
        assert_eq!(s[0], 0x00);
        assert_eq!(s[1], 0x80);
    }

    #[test]
    fn rejects_invalid_signature_lengths_and_zero_components() {
        assert_eq!(
            ecdsa_p256_raw_to_der(&[1_u8; 63]),
            Err(DerError::InvalidSignature)
        );
        let mut zero_r = [0_u8; 64];
        zero_r[63] = 1;
        assert_eq!(
            ecdsa_p256_raw_to_der(&zero_r),
            Err(DerError::InvalidSignature)
        );
        let mut zero_s = [0_u8; 64];
        zero_s[31] = 1;
        assert_eq!(
            ecdsa_p256_raw_to_der(&zero_s),
            Err(DerError::InvalidSignature)
        );
    }

    #[test]
    fn rejects_truncated_or_trailing_der() {
        assert!(has_extension_oid(&[], APPLE_LEAF_MARKER_OID).is_err());
        assert!(has_extension_oid(&[0x30, 0x00, 0x00], APPLE_LEAF_MARKER_OID).is_err());
    }
}
