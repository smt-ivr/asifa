// ============================================================
//  tenant_schema.js — הטבלאות הפרטיות של כל מוסד
//  לכל מוסד סט טבלאות משלו שמתחילות במזהה שלו:  t{מזהה}_students, t{מזהה}_classes ...
//  שם הטבלה נבנה רק ממספר המזהה (לא מטקסט של משתמש) — אין אפשרות להזרקה.
//
//  שינוי מבנה בעתיד: מוסיפים גרסה חדשה ל-VERSIONS. כל מוסד מתעדכן אוטומטית
//  בבקשה הראשונה שלו (tenants.schema_version שומר איפה הוא עומד).
// ============================================================

export const prefix = tenantId => {
    const id = Number(tenantId);
    if (!Number.isInteger(id) || id <= 0) throw new Error('bad tenant id');
    return `t${id}_`;
};

// שמות הטבלאות של מוסד
export const tables = tenantId => {
    const p = prefix(tenantId);
    return {
        classes: `${p}classes`,
        students: `${p}students`,
        phones: `${p}student_phones`,
        meetings: `${p}meetings`,
        meetingClasses: `${p}meeting_classes`,
        bookings: `${p}bookings`,
        slots: `${p}booking_slots`,
        absences: `${p}absences`,
        calls: `${p}call_log`,
        registrations: `${p}registrations`,
        regParents: `${p}reg_parents`,
        regFamilies: `${p}reg_families`,
        rules: `${p}student_rules`,
        ops: `${p}auto_ops`
    };
};

const VERSIONS = [
    // גרסה 1 — כיתות, תלמידים, טלפונים, אסיפות, הגדרות כיתה באסיפה
    t => [
        `CREATE TABLE IF NOT EXISTS ${t.classes} (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL UNIQUE,
            teacher_name TEXT,
            sort_order INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL
        )`,
        `CREATE TABLE IF NOT EXISTS ${t.students} (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            first_name TEXT NOT NULL,
            last_name TEXT NOT NULL DEFAULT '',
            class_id INTEGER REFERENCES ${t.classes}(id) ON DELETE SET NULL,
            id_number TEXT,
            father_name TEXT,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        )`,
        `CREATE INDEX IF NOT EXISTS ${t.students}_class ON ${t.students}(class_id)`,
        `CREATE TABLE IF NOT EXISTS ${t.phones} (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            student_id INTEGER NOT NULL REFERENCES ${t.students}(id) ON DELETE CASCADE,
            phone TEXT NOT NULL,
            label TEXT,
            sort_order INTEGER NOT NULL DEFAULT 0
        )`,
        `CREATE INDEX IF NOT EXISTS ${t.phones}_student ON ${t.phones}(student_id)`,
        `CREATE INDEX IF NOT EXISTS ${t.phones}_phone ON ${t.phones}(phone)`,
        `CREATE TABLE IF NOT EXISTS ${t.meetings} (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL,
            meeting_date TEXT,
            durations TEXT NOT NULL DEFAULT '[5,10]',
            notes TEXT,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        )`,
        `CREATE TABLE IF NOT EXISTS ${t.meetingClasses} (
            meeting_id INTEGER NOT NULL REFERENCES ${t.meetings}(id) ON DELETE CASCADE,
            class_id INTEGER NOT NULL REFERENCES ${t.classes}(id) ON DELETE CASCADE,
            start_time TEXT NOT NULL,
            end_time TEXT NOT NULL,
            durations TEXT NOT NULL,
            PRIMARY KEY (meeting_id, class_id)
        )`
    ]
    ,
    // גרסה 2 — קו טלפוני: מצב הרשמה לאסיפה, תורים, פרקי זמן תפוסים, "לא נוכל להגיע", יומן שיחות
    t => [
        `ALTER TABLE ${t.meetings} ADD COLUMN phone_status TEXT NOT NULL DEFAULT 'closed'`,
        `ALTER TABLE ${t.meetings} ADD COLUMN booking_closes_at TEXT`,
        `CREATE TABLE IF NOT EXISTS ${t.bookings} (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            meeting_id INTEGER NOT NULL,
            class_id INTEGER NOT NULL,
            student_id INTEGER NOT NULL,
            start_min INTEGER NOT NULL,
            duration INTEGER NOT NULL,
            source TEXT NOT NULL,
            phone TEXT,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            UNIQUE (meeting_id, student_id)
        )`,
        `CREATE TABLE IF NOT EXISTS ${t.slots} (
            meeting_id INTEGER NOT NULL,
            class_id INTEGER NOT NULL,
            slot_min INTEGER NOT NULL,
            booking_id INTEGER NOT NULL,
            PRIMARY KEY (meeting_id, class_id, slot_min)
        )`,
        `CREATE INDEX IF NOT EXISTS ${t.slots}_booking ON ${t.slots}(booking_id)`,
        `CREATE TABLE IF NOT EXISTS ${t.absences} (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            meeting_id INTEGER NOT NULL,
            student_id INTEGER NOT NULL,
            phone TEXT,
            source TEXT NOT NULL,
            handled INTEGER NOT NULL DEFAULT 0,
            note TEXT,
            created_at TEXT NOT NULL,
            UNIQUE (meeting_id, student_id)
        )`,
        `CREATE TABLE IF NOT EXISTS ${t.calls} (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            phone TEXT,
            call_id TEXT,
            action TEXT NOT NULL,
            student_id INTEGER,
            details TEXT,
            created_at TEXT NOT NULL
        )`
    ]
    ,
    // גרסה 3 — פתיחת הרשמה מתוזמנת עם קדימות למשפחות גדולות, וחלון תורים לפי הביקוש
    t => [
        `ALTER TABLE ${t.meetings} ADD COLUMN open_at TEXT`,
        `ALTER TABLE ${t.meetings} ADD COLUMN early_open_at TEXT`,
        `ALTER TABLE ${t.meetings} ADD COLUMN early_min_kids INTEGER NOT NULL DEFAULT 2`,
        `ALTER TABLE ${t.meetings} ADD COLUMN capacity_mode TEXT NOT NULL DEFAULT 'auto'`,
        `ALTER TABLE ${t.meetings} ADD COLUMN capacity_margin INTEGER NOT NULL DEFAULT 1`
    ]
    ,
    // גרסה 4 — רישום טלפוני לפעוטון / גן (registration/): הנרשמים, ורשימת הטלפונים המורשים
    t => [
        `CREATE TABLE IF NOT EXISTS ${t.registrations} (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            status TEXT NOT NULL DEFAULT 'registered',
            phone TEXT,
            parent_name TEXT,
            track TEXT,
            track_year TEXT,
            id_number TEXT,
            heb_year INTEGER,
            heb_month INTEGER,
            heb_day INTEGER,
            greg_date TEXT,
            child_name TEXT,
            recording TEXT,
            source TEXT NOT NULL,
            call_id TEXT,
            notes TEXT,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        )`,
        `CREATE INDEX IF NOT EXISTS ${t.registrations}_idnum ON ${t.registrations}(id_number)`,
        `CREATE INDEX IF NOT EXISTS ${t.registrations}_phone ON ${t.registrations}(phone)`,
        `CREATE TABLE IF NOT EXISTS ${t.regParents} (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            phone TEXT NOT NULL UNIQUE,
            name TEXT,
            notes TEXT,
            created_at TEXT NOT NULL
        )`
    ],
    // גרסה 5 — משפחות מורשות: לכל משפחה כמה טלפונים (reg_parents.family_id). כל מספר קיים הופך למשפחה משלו
    t => [
        `CREATE TABLE IF NOT EXISTS ${t.regFamilies} (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT,
            notes TEXT,
            created_at TEXT NOT NULL
        )`,
        `ALTER TABLE ${t.regParents} ADD COLUMN family_id INTEGER`,
        `INSERT INTO ${t.regFamilies} (id, name, notes, created_at) SELECT id, name, NULL, created_at FROM ${t.regParents}`,
        `UPDATE ${t.regParents} SET family_id = id`,
        `CREATE INDEX IF NOT EXISTS ${t.regParents}_family ON ${t.regParents}(family_id)`
    ],
    // גרסה 6 — מרווח ביטחון בסוף כל כיתה: הדקות האחרונות נפתחות להורים רק כשכל השאר מלא.
    //            reserve_minutes באסיפה = ברירת המחדל לכל הכיתות; בכיתה (NULL = כמו האסיפה)
    t => [
        `ALTER TABLE ${t.meetings} ADD COLUMN reserve_minutes INTEGER NOT NULL DEFAULT 15`,
        `ALTER TABLE ${t.meetingClasses} ADD COLUMN reserve_minutes INTEGER`
    ],
    // גרסה 7 — הרחבה כשאין ברירה: אחרי סוף שעות הכיתה, עד overflow_end (HH:MM), רק כשכל השעות הרגילות מלאות
    t => [
        `ALTER TABLE ${t.meetingClasses} ADD COLUMN overflow_end TEXT`
    ],
    // גרסה 8 — תלמידים מוחרגים: שעות שבהן אסור להורים לקבוע לתלמיד (לכל אסיפה)
    t => [
        `CREATE TABLE IF NOT EXISTS ${t.rules} (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            meeting_id INTEGER NOT NULL,
            student_id INTEGER NOT NULL,
            block_from TEXT NOT NULL,
            block_to TEXT NOT NULL,
            note TEXT,
            created_at TEXT NOT NULL
        )`,
        `CREATE INDEX IF NOT EXISTS ${t.rules}_ms ON ${t.rules}(meeting_id, student_id)`
    ],
    // גרסה 9 — חסימה יחסית לסוף הפגישות (לא בשעון), ו"בלי חורים" להורים בטלפון
    t => [
        `ALTER TABLE ${t.rules} ADD COLUMN before_end INTEGER`,
        `ALTER TABLE ${t.meetings} ADD COLUMN no_gaps INTEGER NOT NULL DEFAULT 0`
    ],
    // גרסה 10 — יומן פעולות אוטומטיות (שיבוץ / צופף) עם מצב לפני ואחרי, לשחזור
    t => [
        `CREATE TABLE IF NOT EXISTS ${t.ops} (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            meeting_id INTEGER NOT NULL,
            kind TEXT NOT NULL,
            title TEXT,
            items TEXT NOT NULL,
            by_name TEXT,
            created_at TEXT NOT NULL,
            undone_at TEXT,
            undone_by TEXT,
            undo_note TEXT
        )`,
        `CREATE INDEX IF NOT EXISTS ${t.ops}_m ON ${t.ops}(meeting_id)`
    ]
];

export const LATEST = VERSIONS.length;

// יוצר / מעדכן את טבלאות המוסד עד הגרסה האחרונה
export async function ensureTenantSchema(env, tenant) {
    if (tenant.schema_version >= LATEST) return;
    const t = tables(tenant.id);
    for (let v = tenant.schema_version; v < LATEST; v++) {
        const stmts = VERSIONS[v](t).map(sql => env.DB.prepare(sql));
        stmts.push(env.DB.prepare('UPDATE tenants SET schema_version = ? WHERE id = ?').bind(v + 1, tenant.id));
        await env.DB.batch(stmts);
    }
    tenant.schema_version = LATEST;
}

// מחיקת כל הטבלאות של מוסד (במחיקת מוסד)
export async function dropTenantTables(env, tenantId) {
    const p = prefix(tenantId);
    const { results } = await env.DB.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE ?").bind(`${p}%`).all();
    const names = results.map(r => r.name).filter(n => n.startsWith(p) && /^t\d+_[a-z_]+$/.test(n));
    // סדר: קודם טבלאות שתלויות באחרות
    const order = ['registrations', 'reg_parents', 'reg_families', 'booking_slots', 'bookings', 'absences', 'call_log', 'meeting_classes', 'meetings', 'student_phones', 'students', 'classes'];
    names.sort((a, b) => order.indexOf(a.slice(p.length)) - order.indexOf(b.slice(p.length)));
    if (names.length) await env.DB.batch(names.map(n => env.DB.prepare(`DROP TABLE IF EXISTS ${n}`)));
}
