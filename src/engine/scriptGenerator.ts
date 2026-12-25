import type { CleaningStep, SourceFormat } from './types';

function pyStr(value: string): string {
  return JSON.stringify(value);
}

function pyList(values: string[]): string {
  return `[${values.map((v) => pyStr(v)).join(', ')}]`;
}

export function generatePythonScript(
  fileName: string,
  sourceFormat: SourceFormat,
  steps: CleaningStep[],
): string {
  const safeFile = fileName || 'dataset.csv';
  const loadLine =
    sourceFormat === 'xlsx' || sourceFormat === 'xls'
      ? `df = pd.read_excel(${pyStr(safeFile)})`
      : sourceFormat === 'json'
        ? `df = pd.read_json(${pyStr(safeFile)})`
        : sourceFormat === 'tsv'
          ? `df = pd.read_csv(${pyStr(safeFile)}, sep="\\t")`
          : `df = pd.read_csv(${pyStr(safeFile)})`;

  const enabledSteps = steps.filter((s) => s.enabled);

  const lines: string[] = [
    'import re',
    'import numpy as np',
    'import pandas as pd',
    '',
    '# Load dataset',
    loadLine,
    'original_shape = df.shape',
    '',
  ];

  if (enabledSteps.length === 0) {
    lines.push('# No cleaning steps applied yet.');
  }

  enabledSteps.forEach((step, idx) => {
    lines.push(`# Step ${idx + 1}: ${step.label}`);
    const cols = step.params.columns && step.params.columns.length > 0 ? step.params.columns : null;

    switch (step.type) {
      case 'normalize_placeholders': {
        const tokens = step.params.placeholders ?? ['N/A', 'n/a', 'NA', 'NULL', 'null', '-', '--', 'TBD', 'unknown', ''];
        lines.push(`placeholders = {${tokens.map((t) => pyStr(t.toLowerCase())).join(', ')}}`);
        if (cols) {
          lines.push(`target_cols = [c for c in ${pyList(cols)} if c in df.columns]`);
        } else {
          lines.push('target_cols = df.select_dtypes(include=["object", "string"]).columns.tolist()');
        }
        lines.push('for col in target_cols:');
        lines.push('    s = df[col]');
        lines.push('    mask = s.notna() & s.astype(str).str.strip().str.lower().isin(placeholders)');
        lines.push('    df.loc[mask, col] = np.nan');
        break;
      }

      case 'strip_whitespace': {
        if (cols) {
          lines.push(`target_cols = [c for c in ${pyList(cols)} if c in df.columns]`);
        } else {
          lines.push('target_cols = df.select_dtypes(include=["object", "string"]).columns.tolist()');
        }
        lines.push('for col in target_cols:');
        lines.push('    mask = df[col].notna()');
        if (step.params.collapseSpaces !== false) {
          lines.push('    df.loc[mask, col] = df.loc[mask, col].astype(str).str.strip().str.replace(r"\\s+", " ", regex=True)');
        } else {
          lines.push('    df.loc[mask, col] = df.loc[mask, col].astype(str).str.strip()');
        }
        break;
      }

      case 'case_normalize': {
        const mode = step.params.caseMode ?? 'lower';
        if (cols) {
          lines.push(`target_cols = [c for c in ${pyList(cols)} if c in df.columns]`);
        } else {
          lines.push('target_cols = df.select_dtypes(include=["object", "string"]).columns.tolist()');
        }
        lines.push('for col in target_cols:');
        lines.push('    mask = df[col].notna()');
        if (mode === 'upper') {
          lines.push('    df.loc[mask, col] = df.loc[mask, col].astype(str).str.upper()');
        } else if (mode === 'title') {
          lines.push('    df.loc[mask, col] = df.loc[mask, col].astype(str).str.title()');
        } else {
          lines.push('    df.loc[mask, col] = df.loc[mask, col].astype(str).str.lower()');
        }
        break;
      }

      case 'drop_duplicates': {
        const keep = step.params.keep === 'none' ? 'False' : pyStr(step.params.keep ?? 'first');
        if (cols) {
          lines.push(`subset_cols = [c for c in ${pyList(cols)} if c in df.columns]`);
          lines.push(`df = df.drop_duplicates(subset=subset_cols or None, keep=${keep})`);
        } else {
          lines.push(`df = df.drop_duplicates(keep=${keep})`);
        }
        break;
      }

      case 'fill_missing': {
        const strategy = step.params.strategy ?? 'mode';
        if (cols) {
          lines.push(`target_cols = [c for c in ${pyList(cols)} if c in df.columns]`);
        } else {
          lines.push('target_cols = df.columns.tolist()');
        }
        lines.push('for col in target_cols:');
        if (strategy === 'mean' || strategy === 'median') {
          lines.push('    numeric_s = pd.to_numeric(df[col], errors="coerce")');
          lines.push('    if numeric_s.notna().any():');
          lines.push(`        fill_val = numeric_s.${strategy}()`);
          lines.push('        df[col] = df[col].fillna(round(float(fill_val), 4))');
        } else if (strategy === 'mode') {
          lines.push('    modes = df[col].mode(dropna=True)');
          lines.push('    if len(modes) > 0:');
          lines.push('        df[col] = df[col].fillna(modes.iloc[0])');
        } else if (strategy === 'ffill') {
          lines.push('    df[col] = df[col].ffill()');
        } else if (strategy === 'bfill') {
          lines.push('    df[col] = df[col].bfill()');
        } else {
          lines.push(`    df[col] = df[col].fillna(${pyStr(step.params.constantValue ?? '')})`);
        }
        break;
      }

      case 'drop_missing_rows': {
        const how = step.params.how ?? 'any';
        if (cols) {
          lines.push(`subset_cols = [c for c in ${pyList(cols)} if c in df.columns]`);
          lines.push(`df = df.dropna(subset=subset_cols or None, how=${pyStr(how)})`);
        } else {
          lines.push(`df = df.dropna(how=${pyStr(how)})`);
        }
        break;
      }

      case 'drop_columns': {
        if (cols) {
          lines.push(`df = df.drop(columns=[c for c in ${pyList(cols)} if c in df.columns])`);
        }
        break;
      }

      case 'rename_column': {
        if (step.params.oldName && step.params.newName) {
          lines.push(`df = df.rename(columns={${pyStr(step.params.oldName)}: ${pyStr(step.params.newName)}})`);
        }
        break;
      }

      case 'fill_column': {
        const val = step.params.constantValue ?? '';
        if (cols) {
          lines.push(`for col in [c for c in ${pyList(cols)} if c in df.columns]:`);
          if (step.params.fillMode === 'all_rows') {
            lines.push(`    df[col] = ${pyStr(val)}`);
          } else {
            lines.push(`    df[col] = df[col].fillna(${pyStr(val)})`);
          }
        }
        break;
      }

      case 'cast_type': {
        const target = step.params.targetType ?? 'string';
        if (cols) {
          lines.push(`for col in [c for c in ${pyList(cols)} if c in df.columns]:`);
          if (target === 'numeric') {
            if (step.params.stripSymbols !== false) {
              lines.push('    cleaned = df[col].astype(str).str.replace(r"[$,€£%,\\s]", "", regex=True).where(df[col].notna(), np.nan)');
              lines.push('    df[col] = pd.to_numeric(cleaned, errors="coerce")');
            } else {
              lines.push('    df[col] = pd.to_numeric(df[col], errors="coerce")');
            }
          } else if (target === 'datetime') {
            const dfmt = step.params.dateFormat === 'MM/DD/YYYY' ? '%m/%d/%Y' : step.params.dateFormat === 'DD/MM/YYYY' ? '%d/%m/%Y' : '%Y-%m-%d';
            lines.push(`    df[col] = pd.to_datetime(df[col], errors="coerce", format="mixed", dayfirst=${step.params.dayFirst ? 'True' : 'False'})`);
            lines.push(`    # Format for display: df[col].dt.strftime(${pyStr(dfmt)})`);
          } else if (target === 'boolean') {
            lines.push('    bool_map = {"true": True, "1": True, "yes": True, "y": True, "t": True, "false": False, "0": False, "no": False, "n": False, "f": False}');
            lines.push('    df[col] = df[col].astype(str).str.strip().str.lower().map(bool_map).astype("boolean")');
          } else {
            lines.push('    df[col] = df[col].astype("string")');
          }
        }
        break;
      }

      case 'auto_cast': {
        lines.push('bool_map = {"true": True, "1": True, "yes": True, "y": True, "t": True, "false": False, "0": False, "no": False, "n": False, "f": False}');
        lines.push('for col in df.select_dtypes(include=["object", "string"]).columns.tolist():');
        lines.push('    non_null = df[col].dropna()');
        lines.push('    if len(non_null) == 0:');
        lines.push('        continue');
        lines.push('    lowered = non_null.astype(str).str.strip().str.lower()');
        lines.push('    if lowered.isin(bool_map.keys()).mean() >= 0.95:');
        lines.push('        df[col] = df[col].astype(str).str.strip().str.lower().map(bool_map).astype("boolean")');
        lines.push('        continue');
        lines.push('    num_str = non_null.astype(str).str.replace(r"[$,€£%,\\s]", "", regex=True)');
        lines.push('    num_parsed = pd.to_numeric(num_str, errors="coerce")');
        lines.push('    if num_parsed.notna().mean() >= 0.80:');
        lines.push('        full_num = df[col].astype(str).str.replace(r"[$,€£%,\\s]", "", regex=True).where(df[col].notna(), np.nan)');
        lines.push('        df[col] = pd.to_numeric(full_num, errors="coerce")');
        lines.push('        continue');
        lines.push('    dt_parsed = pd.to_datetime(non_null, errors="coerce", format="mixed")');
        lines.push('    if dt_parsed.notna().mean() >= 0.80:');
        lines.push('        df[col] = pd.to_datetime(df[col], errors="coerce", format="mixed")');
        break;
      }

      case 'edit_cell': {
        const idx = step.params.editOrigIndex;
        const col = step.params.editColumn;
        const val = step.params.editValue;
        if (idx !== undefined && col) {
          const pyVal =
            val === null || val === undefined
              ? 'np.nan'
              : typeof val === 'number'
                ? String(val)
                : typeof val === 'boolean'
                  ? val
                    ? 'True'
                    : 'False'
                  : pyStr(val);
          lines.push(`if ${pyStr(col)} in df.columns and ${idx} in df.index:`);
          lines.push(`    df.at[${idx}, ${pyStr(col)}] = ${pyVal}`);
        }
        break;
      }

      case 'delete_row': {
        const idx = step.params.editOrigIndex;
        if (idx !== undefined) {
          lines.push(`if ${idx} in df.index:`);
          lines.push(`    df = df.drop(index=${idx})`);
        }
        break;
      }

      case 'add_row': {
        const rv = step.params.newRowValues ?? {};
        const entries = Object.entries(rv).map(([k, v]) => {
          const pyVal =
            v === null || v === undefined
              ? 'np.nan'
              : typeof v === 'number'
                ? String(v)
                : typeof v === 'boolean'
                  ? v
                    ? 'True'
                    : 'False'
                  : pyStr(v);
          return `${pyStr(k)}: ${pyVal}`;
        });
        lines.push(`new_row = {${entries.join(', ')}}`);
        lines.push('df = pd.concat([df, pd.DataFrame([new_row])], ignore_index=True)');
        break;
      }
    }
    lines.push('');
  });

  lines.push('df = df.reset_index(drop=True)');
  lines.push('print(f"Cleaned shape: {original_shape} -> {df.shape}")');
  lines.push('print(df.dtypes)');
  lines.push('');
  lines.push('# Export cleaned dataset');
  lines.push('df.to_csv("cleaned_dataset.csv", index=False)');
  lines.push('# df.to_excel("cleaned_dataset.xlsx", index=False)');
  lines.push('');

  return lines.join('\n');
}
