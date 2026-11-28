-- CR2-7 (ADR-0014 §8.1): the operator realm runs as rd_platform. The API's role rd_app keeps
-- only what it shows tenants: an operator's id and display name (audit logs, support grants).
REVOKE ALL ON platform_admins, platform_sessions FROM rd_app;
GRANT SELECT (id, display_name) ON platform_admins TO rd_app;
