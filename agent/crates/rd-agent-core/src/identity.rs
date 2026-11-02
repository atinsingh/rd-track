//! Device identity persisted after enrollment.

use serde::{Deserialize, Serialize};

use crate::family_rules::KeySet;
use crate::policy::PinnedKey;

/// Non-secret enrollment data (the credential itself lives in the
/// [`CredentialStore`](crate::platform::CredentialStore)).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DeviceIdentity {
    /// Server base URL.
    pub server_url: String,
    /// Device id.
    pub device_id: String,
    /// User id.
    pub user_id: String,
    /// Organization id.
    pub organization_id: String,
    /// Pinned policy signing key.
    pub policy_signing_key: PinnedKey,
    /// Set when the server revoked the device; the credential has been wiped.
    #[serde(default)]
    pub revoked: bool,
    /// The employee's own dashboard, as given by the server at enrollment.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub dashboard_url: Option<String>,
    /// Family mode (OK-157): the signing keys pinned at enrolment (`current` and `next`), which
    /// verify the family rules. Present only for a family device; Track devices have none.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub signing_keys: Option<KeySet>,
}

impl DeviceIdentity {
    /// A family device: enrolled with a device key and a pinned key set. Track capture never
    /// starts on it (OK-115b AC4).
    pub fn is_family(&self) -> bool {
        self.signing_keys.is_some()
    }
}
