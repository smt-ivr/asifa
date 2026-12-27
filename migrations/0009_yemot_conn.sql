-- חיבור אחד לימות המשיח לכל מוסד (משמש את ההקלטות, קו הרישום וכל מה שצריך גישה למערכת)
ALTER TABLE tenants ADD COLUMN yemot_system TEXT;
ALTER TABLE tenants ADD COLUMN yemot_token TEXT;
