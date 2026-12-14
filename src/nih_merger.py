# =============================================================================
# STEP 2 - NIH RePORTER MERGER & AGGREGATOR
# =============================================================================
# Reads every annual NIH ExPORTER project CSV, normalises the grant
# identifiers, sums the cost of each grant across all fiscal years and emits
# ``data/processed/MASTER_NIH_Projects.csv`` - one row per unique grant
# core ID with its full historical funding total and a per-year breakdown.
# It also writes ``data/processed/NIH_yearly_totals.csv``: all NIH funding per
# fiscal year, used to express the attributed funding as a share of the total.
#
# How ExPORTER stores money (and why the rules below matter):
#   * Every award appears once per fiscal year as a PARENT row (empty
#     SUBPROJECT_ID) whose TOTAL_COST is the whole award for that year.
#   * Multi-project awards (P01, P30, U19, ...) ALSO list one row per
#     component (SUBPROJECT_ID filled) with TOTAL_COST_SUB_PROJECT. Those
#     component amounts are already INCLUDED in the parent's TOTAL_COST, so a
#     component row only adds money when its award has no funded parent row.
#   * For fiscal years 1985-1999 the project CSVs carry no costs at all. The
#     companion ``RePORTER_PRJFUNDING_C_FY*.csv`` holds them, one row per
#     project row, linked by APPLICATION_ID + SUBPROJECT_ID. Each project row
#     therefore receives ITS OWN cost, never the grant's annual total.
#
# The helpers in this module are shared with step 3
# (:mod:`src.pi_history_generator`) so both tables count money the same way.
# =============================================================================
import glob
import os
import re

import pandas as pd
from tqdm import tqdm

from src.config import BASE_DIR, NON_NIH_AGENCIES

# Columns kept when reading each annual project CSV (all others are skipped).
TARGET_COLUMNS = {
    "APPLICATION_ID",          # row key that links a project row to its historical cost row
    "CORE_PROJECT_NUM",        # grant number without type/year/suffix, e.g. "R01AG008179"
    "PROJECT_NUM",             # older alias of CORE_PROJECT_NUM in some files
    "FULL_PROJECT_NUM",        # one award in one year, e.g. "5R01AG008179-05" (supplements differ)
    "SUBPROJECT_ID",           # empty on the parent row, filled on each component row
    "TOTAL_COST",              # parent rows: whole award for the fiscal year
    "TOTAL_COST_SUB_PROJECT",  # component rows: the component's share of the award
    "ADMINISTERING_IC",        # agency or institute that runs the award, e.g. "CA" (NCI), "FD" (FDA)
}


def extract_core_id(x):
    """Vectorised cleaner that extracts the canonical 8-character NIH core ID.

    Examples::

        "5R01AG008179-05" -> "AG008179"
        "1R01CA0001-01"   -> "CA000001"  (zero-padded)
        "5R01AGOO8179-05" -> "AG008179"  (OCR 'O' fixed)

    Returns ``None`` for inputs that do not contain a recognisable core ID.
    """
    if pd.isna(x):
        return None

    match = re.search(r'([A-Z]{2})[- ]?([0-9O]{5,6})', str(x).upper())
    if match:
        letters = match.group(1)
        digits = match.group(2).replace('O', '0')
        if len(digits) == 5:
            digits = '0' + digits
        if len(digits) == 6:
            return f"{letters}{digits}"
    return None


def to_amount(values):
    """Turn an ExPORTER cost column ("1,234", "", NaN) into floats; missing -> 0."""
    text = values.astype(str).str.replace(',', '', regex=False)  # drop thousands separators
    return pd.to_numeric(text, errors='coerce').fillna(0.0)      # non-numbers/blanks become 0


def is_subproject(rows):
    """True for component rows (SUBPROJECT_ID filled), False for parent rows."""
    return rows['SUBPROJECT_ID'].fillna('').astype(str).str.strip().ne('')  # blank id = parent


def subproject_key(values):
    """Normalise SUBPROJECT_ID so the project and funding files agree ("0001" == "1")."""
    numbers = pd.to_numeric(values, errors='coerce')                # "0001" -> 1.0; blank -> NaN
    return numbers.map(lambda n: '' if pd.isna(n) else str(int(n)))  # 1.0 -> "1"; parent -> ""


def load_historical_costs(funding_filepath):
    """Read one PRJFUNDING file (FY1985-1999): one cost row per application/component."""
    funding = pd.read_csv(
        funding_filepath, dtype=str, encoding='latin1',             # keep ids as text ("0001")
        usecols=['APPLICATION_ID', 'SUBPROJECT_ID', 'TOTAL_COST', 'TOTAL_COST_SUB_PROJECT'],
    )
    funding['SUB_KEY'] = subproject_key(funding['SUBPROJECT_ID'])  # comparable component id
    return funding.drop(columns='SUBPROJECT_ID')                    # join keys + the two costs


def attach_historical_costs(rows, funding):
    """Give each FY1985-1999 project row the cost of its own funding row."""
    rows = rows.drop(columns=['TOTAL_COST', 'TOTAL_COST_SUB_PROJECT'],  # these are empty pre-2000
                     errors='ignore')
    rows = rows.assign(SUB_KEY=subproject_key(rows['SUBPROJECT_ID']))   # same key as the funding file
    rows = rows.merge(funding, on=['APPLICATION_ID', 'SUB_KEY'],         # exact row-to-row link
                      how='left', validate='many_to_one')                # fail loudly on duplicate keys
    return rows.drop(columns='SUB_KEY')                                  # helper key no longer needed


def award_cost(rows):
    """Money each row adds to its GRANT total for one fiscal year (no double counting).

    Parent rows count their TOTAL_COST. Component rows count their
    TOTAL_COST_SUB_PROJECT only when the award has no funded parent row,
    because a funded parent already includes every component.
    """
    sub = is_subproject(rows)                                    # which rows are components
    parent_cost = to_amount(rows['TOTAL_COST'])                  # award total (parent rows)
    component_cost = to_amount(rows['TOTAL_COST_SUB_PROJECT'])   # component share (component rows)
    funded_awards = set(rows.loc[~sub & (parent_cost > 0), 'FULL_PROJECT_NUM'])  # awards with a funded parent
    covered = (sub & rows['FULL_PROJECT_NUM'].notna()             # components already inside a parent
               & rows['FULL_PROJECT_NUM'].isin(funded_awards))
    component_cost = component_cost.where(~covered, 0.0)          # ...so they add nothing
    return parent_cost.where(~sub, component_cost)                # parent -> parent cost, else component cost


def merge_nih_csvs(
        input_folder=os.path.join(BASE_DIR, "data", "raw", "nih_reporter"),
        output_file=os.path.join(BASE_DIR, "data", "processed", "MASTER_NIH_Projects.csv"),
):
    """Merge all annual NIH project CSVs into a single per-grant table."""
    temp_file = os.path.join(BASE_DIR, "data", "processed", "TEMP_NIH_Merged.csv")
    if os.path.exists(temp_file):          # start clean if a previous run was interrupted
        os.remove(temp_file)
    print("PHASE 1: Per-year grant costs (one amount per award, no double counting)...")

    search_pattern = os.path.join(input_folder, "RePORTER_PRJ_C_FY*.csv")
    prj_files = sorted(glob.glob(search_pattern))

    if not prj_files:
        print("[!] No PRJ CSV files found. Make sure the ZIPs were extracted.")
        return

    first_file = True
    yearly_totals = []                     # all NIH funding, one entry per fiscal year

    for prj_file in tqdm(prj_files, desc="Processing FY files"):
        # Fiscal year from the filename (0 if the pattern is missing).
        match = re.search(r'FY(\d{4})', os.path.basename(prj_file))
        fiscal_year = int(match.group(1)) if match else 0

        # One fiscal year at a time: only the needed columns, read as text.
        rows = pd.read_csv(prj_file, dtype=str, encoding='latin1',
                           usecols=lambda c: c in TARGET_COLUMNS)

        id_col = 'CORE_PROJECT_NUM' if 'CORE_PROJECT_NUM' in rows.columns else 'PROJECT_NUM'
        if id_col not in rows.columns:
            continue

        rows = rows.dropna(subset=[id_col])                         # rows without a grant number
        rows['Cleaned_ID'] = rows[id_col].apply(extract_core_id)    # "R01AG008179" -> "AG008179"
        rows = rows.dropna(subset=['Cleaned_ID'])                   # unparseable grant numbers

        # FY1985-1999: costs live in the PRJFUNDING file -> attach row by row.
        funding_file = os.path.join(input_folder, f"RePORTER_PRJFUNDING_C_FY{fiscal_year}.csv")
        if 1985 <= fiscal_year <= 1999 and os.path.exists(funding_file):
            rows = attach_historical_costs(rows, load_historical_costs(funding_file))

        rows['COMBINED_COST'] = award_cost(rows)                    # parent once, components only if needed

        # All NIH funding of the year (awards of other agencies left out).
        is_nih = ~rows['ADMINISTERING_IC'].isin(NON_NIH_AGENCIES)
        yearly_totals.append({'Fiscal_Year': fiscal_year,
                              'NIH_Funding': rows.loc[is_nih, 'COMBINED_COST'].sum()})

        # One row per grant and fiscal year.
        yearly = rows.groupby('Cleaned_ID', as_index=False)['COMBINED_COST'].sum()
        yearly['Fiscal_Year'] = fiscal_year
        yearly[['Cleaned_ID', 'Fiscal_Year', 'COMBINED_COST']].to_csv(
            temp_file, mode='a', index=False, header=first_file)
        first_file = False

    totals_file = os.path.join(os.path.dirname(output_file), 'NIH_yearly_totals.csv')
    pd.DataFrame(yearly_totals).sort_values('Fiscal_Year').to_csv(totals_file, index=False)

    print("\nPHASE 2: Aggregating grants into unique rows...")
    df = pd.read_csv(temp_file, low_memory=False)

    # Build a "FY1995: 123456.78; FY1996: ..." string for human inspection.
    df['Year_Cost_Str'] = (
        "FY" + df['Fiscal_Year'].astype(str) + ": " + df['COMBINED_COST'].astype(str)
    )

    print(" -> Grouping and summing total historical costs...")
    aggregated_df = df.groupby('Cleaned_ID').agg(
        Yearly_Funding_Breakdown=('Year_Cost_Str', lambda x: '; '.join(x)),
        Final_Total_Cost=('COMBINED_COST', 'sum'),
    ).reset_index()

    # First fiscal year in which the grant received money (used by step 4 to
    # drop grants that only started after a paper was published).
    first_funded = (df[df['COMBINED_COST'] > 0]                  # funded grant-years only
                    .groupby('Cleaned_ID')['Fiscal_Year'].min()  # earliest of them
                    .rename('First_Funded_FY'))
    aggregated_df = aggregated_df.merge(first_funded, on='Cleaned_ID', how='left')
    aggregated_df['First_Funded_FY'] = aggregated_df['First_Funded_FY'].astype('Int64')  # keep NA, no ".0"

    aggregated_df.to_csv(output_file, index=False)

    if os.path.exists(temp_file):
        os.remove(temp_file)

    print(f"\nDone. Aggregated master dataset written to: {output_file}")


if __name__ == "__main__":
    merge_nih_csvs()
