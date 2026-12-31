-- Columna aditiva para guardar el slug dinámico del catálogo SaaS ('prueba', 'crece', 'escala', 'ascension')
-- sin reconstruir la tabla `tenants` ni romper el CHECK histórico `plan IN ('Prueba', 'Pro', 'Escala')` en D1/SQLite.

ALTER TABLE tenants ADD COLUMN plan_slug TEXT;

UPDATE tenants
SET plan_slug = CASE lower(plan)
  WHEN 'prueba' THEN 'prueba'
  WHEN 'escala' THEN 'escala'
  ELSE 'crece'
END
WHERE plan_slug IS NULL;
