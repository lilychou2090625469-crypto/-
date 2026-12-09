CREATE TABLE IF NOT EXISTS phone_numbers (
  number TEXT PRIMARY KEY NOT NULL
    CHECK(length(number) BETWEEN 1 AND 4 AND number NOT GLOB '*[^0-9]*' AND number <> '2024'),
  owner_hash TEXT NOT NULL,
  message TEXT CHECK(message IS NULL OR length(message) <= 240),
  updated_at TEXT
);

CREATE TABLE IF NOT EXISTS phone_messages (
  id INTEGER PRIMARY KEY,
  recipient TEXT NOT NULL CHECK(length(recipient)=4 AND recipient NOT GLOB '*[^0-9]*' AND recipient<>'2024'),
  sender TEXT NOT NULL REFERENCES phone_numbers(number),
  message TEXT NOT NULL CHECK(length(message) BETWEEN 1 AND 240),
  legacy_number TEXT UNIQUE
);

CREATE INDEX IF NOT EXISTS phone_messages_recipient ON phone_messages(recipient,id);

INSERT INTO phone_messages (recipient,sender,message,legacy_number)
SELECT number,number,message,number
FROM phone_numbers
WHERE length(number)=4 AND length(message)>0 AND number<>'2024'
ON CONFLICT(legacy_number) DO NOTHING;
