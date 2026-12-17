-- Only the isolated Beta catalog. No source rows, schedules or contact data.
CREATE TABLE locations (
  id TEXT PRIMARY KEY NOT NULL,
  facility TEXT NOT NULL CHECK(length(trim(facility)) BETWEEN 1 AND 180),
  address TEXT NOT NULL CHECK(length(trim(address)) BETWEEN 1 AND 240),
  latitude REAL NOT NULL CHECK(latitude BETWEEN 49 AND 55),
  longitude REAL NOT NULL CHECK(longitude BETWEEN 14 AND 24.3),
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','verified','retired')),
  verified_by TEXT,
  verified_at INTEGER,
  CHECK(status <> 'verified' OR (verified_by IS NOT NULL AND verified_at IS NOT NULL))
) STRICT;

CREATE TABLE location_keys (
  facility_key TEXT NOT NULL CHECK(length(trim(facility_key)) > 0),
  address_key TEXT NOT NULL CHECK(length(trim(address_key)) > 0),
  location_id TEXT NOT NULL REFERENCES locations(id) ON DELETE RESTRICT,
  PRIMARY KEY (facility_key, address_key)
) STRICT;
CREATE INDEX keys_by_location ON location_keys(location_id);

-- Monotonic cursor including removals and changed aliases.
CREATE TABLE changes (
  revision INTEGER PRIMARY KEY AUTOINCREMENT,
  location_id TEXT NOT NULL,
  changed_at INTEGER NOT NULL DEFAULT (unixepoch())
) STRICT;
CREATE TRIGGER location_created AFTER INSERT ON locations BEGIN
  INSERT INTO changes(location_id) VALUES(NEW.id);
END;
CREATE TRIGGER location_updated AFTER UPDATE ON locations BEGIN
  INSERT INTO changes(location_id) VALUES(NEW.id);
END;
CREATE TRIGGER location_removed AFTER DELETE ON locations BEGIN
  INSERT INTO changes(location_id) VALUES(OLD.id);
END;
CREATE TRIGGER key_created AFTER INSERT ON location_keys BEGIN
  INSERT INTO changes(location_id) VALUES(NEW.location_id);
END;
CREATE TRIGGER key_removed AFTER DELETE ON location_keys BEGIN
  INSERT INTO changes(location_id) VALUES(OLD.location_id);
END;
CREATE TRIGGER immutable_key BEFORE UPDATE ON location_keys BEGIN
  SELECT RAISE(ABORT,'Replace aliases with delete and insert');
END;
CREATE TRIGGER immutable_id BEFORE UPDATE OF id ON locations BEGIN
  SELECT RAISE(ABORT,'Location id is immutable');
END;
