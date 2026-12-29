-- A chat belongs to a session, a user, and a role: every visitor shares the three users.
CREATE TABLE chats (
  id TEXT PRIMARY KEY, session_id TEXT NOT NULL, user_id TEXT NOT NULL, role TEXT NOT NULL,
  title TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE INDEX chats_by_owner ON chats (session_id, user_id, updated_at);
CREATE INDEX chats_by_age ON chats (updated_at);

-- One question and its answer. `parts` is the JSON of what the screen shows. `answer` is the text
-- that later questions may give to a model: set only for a finished answer that a model wrote.
CREATE TABLE turns (
  n INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE,
  chat_id TEXT NOT NULL REFERENCES chats (id) ON DELETE CASCADE,
  question TEXT NOT NULL, question_id TEXT, status TEXT NOT NULL,
  answer TEXT, parts TEXT, created_at TEXT NOT NULL
);
CREATE INDEX turns_by_chat ON turns (chat_id, n);
