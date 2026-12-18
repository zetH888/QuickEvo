CREATE TABLE catalog_roles (
    email_hash TEXT PRIMARY KEY NOT NULL CHECK(length(email_hash)=64),
    google_sub TEXT UNIQUE,
    role TEXT NOT NULL CHECK(role IN ('admin','reader'))
) STRICT;
