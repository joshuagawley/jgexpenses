-- Backfill MemberJoined events for existing groups that have not yet emitted any events.
WITH numbered AS (
    SELECT
        gm.group_id,
        gm.user_id,
        gm.joined_at,
        ROW_NUMBER() OVER (PARTITION BY gm.group_id ORDER BY gm.joined_at, gm.user_id) AS seq
    FROM group_members gm
    JOIN groups g ON g.id = gm.group_id
    WHERE g.current_seq = 0
),
inserted AS (
    INSERT INTO group_events (group_id, seq, event_id, actor_id, kind, payload, created_at)
    SELECT
        group_id,
        seq,
        gen_random_uuid(),
        user_id,
        'member_joined',
        jsonb_build_object('type', 'member_joined', 'user_id', user_id),
        joined_at
    FROM numbered
    RETURNING group_id, seq
),
max_seq AS (
    SELECT group_id, MAX(seq) AS max_seq
    FROM inserted
    GROUP BY group_id
)
UPDATE groups g
SET current_seq = m.max_seq
FROM max_seq m
WHERE g.id = m.group_id;
