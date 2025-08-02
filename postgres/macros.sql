-------- BUSCAR TABLAS QUE CONTIENEN EL TEXTO PORPORCIONADO ----------------------
SELECT table_name
FROM information_schema.tables
WHERE table_schema = 'public' -- O tu esquema específico
  AND table_type = 'BASE TABLE'
  AND table_name like '%$SELECTION$%'; -- El comodín % hace la búsqueda


---------- SELECT 10 REGISTRO DE TABLA PROPORCIONADA -----------------------------------
select * from $SELECTION$ limit 10


--------- DETALLE DE LA TABLA PROPORCIONADA ---------------------------
SELECT
    -- Información de la columna
    c.column_name,
    c.data_type,
    c.character_maximum_length,
    
    -- Identificar si es auto-incrementable
    CASE
        WHEN c.column_default IS NOT NULL AND c.column_default LIKE 'nextval(%' THEN 'YES'
        ELSE 'NO'
    END AS is_auto_incrementable,
    
    -- Nombres y tipos de los constraints de la columna
    string_agg(DISTINCT tc.constraint_name, ', ') AS constraint_names,
    string_agg(DISTINCT tc.constraint_type, ', ') AS constraint_types,
    
    -- A qué tabla y columna apunta si es una llave foránea
    MAX(CASE WHEN tc.constraint_type = 'FOREIGN KEY' THEN ccu.table_name END) AS foreign_table_name,
    MAX(CASE WHEN tc.constraint_type = 'FOREIGN KEY' THEN ccu.column_name END) AS foreign_column_name
    
FROM
    information_schema.columns AS c
LEFT JOIN
    information_schema.key_column_usage AS kcu
    ON c.table_name = kcu.table_name
    AND c.column_name = kcu.column_name
    AND c.table_schema = kcu.table_schema
LEFT JOIN
    information_schema.table_constraints AS tc
    ON kcu.constraint_name = tc.constraint_name
    AND kcu.table_schema = tc.table_schema
LEFT JOIN
    information_schema.constraint_column_usage AS ccu
    ON tc.constraint_name = ccu.constraint_name
    AND tc.constraint_type = 'FOREIGN KEY'
    AND tc.table_schema = ccu.table_schema
WHERE
    c.table_schema = 'public' -- Reemplaza con tu esquema si es diferente
    AND c.table_name = '$SELECTION$' -- Reemplaza con el nombre de tu tabla
GROUP BY
    c.column_name,
    c.data_type,
    c.character_maximum_length,
    c.column_default
ORDER BY
    c.column_name;


--------- BUSCAR FUCNONES, TYPES Y TABLAS POR NOMBRE QUE OCNTENGA EL TEXTO PRIPORCIONADO ---------------
SELECT
    object_name,
    object_type,
    schema_name,
    object_details
FROM (
    -- Busca FUNCIONES
    SELECT
        proname AS object_name,
        'function' AS object_type,
        n.nspname AS schema_name,
        pg_get_function_identity_arguments(p.oid) AS object_details
    FROM
        pg_catalog.pg_proc p
    JOIN
        pg_catalog.pg_namespace n ON n.oid = p.pronamespace
    WHERE
        proname ILIKE '%$SELECTION$%'
        AND n.nspname NOT IN ('pg_catalog', 'information_schema')

    UNION ALL

    -- Busca TABLAS
    SELECT
        relname AS object_name,
        'table' AS object_type,
        n.nspname AS schema_name,
        NULL AS object_details -- Se usa NULL para que el número de columnas coincida con la consulta de funciones
    FROM
        pg_catalog.pg_class c
    JOIN
        pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE
        c.relkind = 'r' -- 'r' indica que el objeto es una tabla regular
        AND relname ILIKE '%$SELECTION$%'
        AND n.nspname NOT IN ('pg_catalog', 'information_schema')

    UNION ALL

    -- Busca TIPOS de datos
    SELECT
        typname AS object_name,
        'type' AS object_type,
        n.nspname AS schema_name,
        NULL AS object_details -- Se usa NULL para que el número de columnas coincida con la consulta de funciones
    FROM
        pg_catalog.pg_type t
    JOIN
        pg_catalog.pg_namespace n ON n.oid = t.typnamespace
    WHERE
        typname ILIKE '%$SELECTION$%'
        AND n.nspname NOT IN ('pg_catalog', 'information_schema')
        AND typtype IN ('b', 'c', 'd', 'e') -- Filtra tipos base, compuestos, de dominio y enum
) AS results
ORDER BY
    object_type,
    schema_name,
    object_name;

------------ SELECCIONAR REGISTRO DE UNA TABLA, BASANDO POR UNA COLUMAN Y SU VALOR  ---------------------
DO $$
DECLARE
    texto TEXT := '$SELECTION$';
    partes TEXT[];
    tabla TEXT;
    columna TEXT;
    valor TEXT;
    r RECORD; -- Variable para almacenar cada fila del resultado
BEGIN
    partes := regexp_split_to_array(texto, '\s+');
    tabla := partes[1];
    columna := partes[2];
    valor := partes[3];

    --RAISE NOTICE 'Buscando en Tabla: %, Columna: %, Valor: %', tabla, columna, valor;
    -- Usamos un FOR...LOOP para iterar sobre los resultados de la consulta dinámica
    FOR r IN EXECUTE format('SELECT * FROM %I WHERE %I = %L', tabla, columna, valor)
    LOOP
        -- RAISE NOTICE para imprimir cada fila en los logs
        RAISE NOTICE E'Resultado: \n %', row_to_json(r);
    END LOOP;
END;
$$;

--------------- GENERA INSERT DINAMICOS DE TABLA, Y OPCIONAL UN ACOLUMAN Y VALOR  -------------------------------------------
DO $$
DECLARE
    -- Texto de entrada: "booking booking_uuid 2c3c8454..."
    texto_busqueda TEXT := '$SELECTION$';
    
    -- Variables para los datos de entrada
    partes_texto TEXT[];
    tabla_busqueda TEXT;
    columna_busqueda TEXT := 'id'; -- Valores por defecto si se requiere
    valor_busqueda TEXT := '1'; -- Valores por defecto
    
    -- Variables para el bucle y la generación de la query
    r RECORD; -- Para almacenar cada fila del resultado
    column_names TEXT; -- Almacena los nombres de las columnas
    column_values TEXT; -- Almacena los valores de las columnas
    insert_statement TEXT; -- Almacena la sentencia INSERT completa
    
    -- --- CAMBIO CLAVE AQUÍ ---
    -- Nueva variable para acumular todas las sentencias INSERT
    all_inserts_text TEXT := '';
    
BEGIN
    -- 1. Analizar el texto de búsqueda
    partes_texto := regexp_split_to_array(texto_busqueda, '\s+');
    tabla_busqueda := partes_texto[1];

    -- Lógica condicional para la búsqueda
    IF array_length(partes_texto, 1) = 3 THEN
        columna_busqueda := partes_texto[2];
        valor_busqueda := partes_texto[3];
        RAISE NOTICE 'Análisis de búsqueda: Tabla=%, Columna=%, Valor=%', tabla_busqueda, columna_busqueda, valor_busqueda;
    ELSIF array_length(partes_texto, 1) = 1 THEN
        RAISE NOTICE 'Análisis de búsqueda: Tabla=%, Buscando en toda la tabla.', tabla_busqueda;
    ELSE
        RAISE EXCEPTION 'Formato de texto de búsqueda inválido. Se espera: "tabla" o "tabla columna valor".';
    END IF;

    -- 2. Obtener los nombres de las columnas para la tabla de forma dinámica
    SELECT string_agg(quote_ident(column_name), ', ' ORDER BY ordinal_position)
    INTO column_names
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = tabla_busqueda
      AND is_updatable = 'YES';

    -- 3. Iterar sobre los resultados de la consulta dinámica
    -- Se usa el valor de la columna y el valor si es opcional
    FOR r IN EXECUTE format(
        'SELECT * FROM %I %s', 
        tabla_busqueda,
        CASE
            WHEN array_length(partes_texto, 1) = 3 THEN format('WHERE %I = %L', columna_busqueda, valor_busqueda)
            ELSE ''
        END
    )
    LOOP
        -- 4. Para cada fila, construir la cadena de valores
        SELECT string_agg(
            CASE
                WHEN p.value IS NULL THEN 'NULL'
                WHEN p.value ~ '^[0-9]+(\.[0-9]+)?$' THEN p.value
                WHEN p.value ~ '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$' THEN quote_literal(p.value)
                ELSE quote_literal(p.value)
            END,
            ', '
        )
        INTO column_values
        FROM jsonb_each_text(to_jsonb(r)) AS p;

        -- 5. Construir la sentencia INSERT completa
        insert_statement := format(
            'INSERT INTO %I (%s) VALUES (%s);',
            tabla_busqueda,
            column_names,
            column_values
        );
        
        -- 6. Acumular la sentencia en la variable de texto global
        all_inserts_text := all_inserts_text || insert_statement || E'\n';
        
    END LOOP;

    -- --- CAMBIO CLAVE AQUÍ ---
    -- 7. Mostrar el resultado una sola vez al final
    IF all_inserts_text != '' THEN
        RAISE NOTICE E'-- Sentencia de Inserción Generada: \n%s', all_inserts_text;
    ELSE
        RAISE NOTICE 'No se encontraron resultados para la consulta.';
    END IF;

END;
$$;
