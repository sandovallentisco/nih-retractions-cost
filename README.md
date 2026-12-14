# NIH Funding Behind Retracted Articles: A Living Analysis

This repository contains the data pipeline, the analysis code, the manuscripts and the online dashboard of an analysis of the NIH funding behind U.S. retracted articles, using the Retraction Watch Database, PubMed and NIH ExPORTER.

It is a "living analysis": a GitHub Actions workflow refreshes the data every week, recomputes every statistic and republishes the dashboard.

## Dashboard

<https://sandovallentisco.github.io/nih-retractions-cost/>

A static site (no server) published with GitHub Pages, with the look of the former Shiny app and a separate [Methods](https://sandovallentisco.github.io/nih-retractions-cost/methods.html) page. Its numbers are computed by `R/analysis.R`, the same code that produces the manuscript, so the article and the dashboard always agree. The old address, <https://sandovallentisco.shinyapps.io/nih-retractions/>, redirects to it.

## How it works

1. **Python pipeline** (`main.py`, `src/`) downloads Retraction Watch and NIH ExPORTER, gets each retracted article's grants and the number of publications of each grant from PubMed, attaches NIH dollars to each grant and links retracted authors to the grants they held.
2. **`build_collision_flags.R`** handles authors whose name matches several NIH investigators: it keeps only the grants of the investigator at the institution of the retracted article.
3. **`R/build_matched_comparison.R`** compares the authors with similar NIH investigators without retracted articles.
4. **`R/analysis.R`** computes every number: attributed funding, distinct and personal grants, time to retraction and the change in the authors' funding.
5. **Outputs**: `preprint.qmd` and `supplementary_materials.qmd` (Quarto) source `R/analysis.R`; `R/build_site_data.R` writes the dashboard data for `site/`.

### Which articles count

Retractions with at least one U.S. affiliation (`src/data_handler.py`). Articles that were retracted and replaced, and retractions due only to the journal or publisher, are left out. The exclusion rules use Retraction Watch's own labels; the log warns if one of them is renamed.

### How the money is counted

- **NIH grants only.** ExPORTER also lists awards of other agencies (AHRQ, CDC, FDA...). They are never counted (`NON_NIH_AGENCIES` in `src/config.py`).
- **Grant totals** (`src/nih_merger.py`). Each award counts once per fiscal year through its parent record. Component (sub-project) costs are added only for awards without a funded parent record, because the parent's total already includes them. Costs for fiscal years 1985-1999 come from the `RePORTER_PRJFUNDING` files, linked record by record (`APPLICATION_ID` + `SUBPROJECT_ID`).
- **Grants that started after the article** (`src/funding_cleaner_linker.py`). A grant is excluded from an article when its first funded fiscal year began after the publication date. Grants first seen in FY1985 are kept, because their real start is unknown.
- **Attributed funding of an article** (`R/analysis.R`). Each grant's award is divided by its number of PubMed publications (found under any spelling of the grant number), and the article receives the sum of its shares of every grant it cites (as in Stern et al., 2014).
- **Investigators' funding** (`src/pi_history_generator.py`). Each project record contributes its own amount. A PI of the parent record is not credited again for the components of that award.

## Project structure

```text
pubmed_funding_project/
|
+-- data/
|   +-- raw/                                  # Source data (large; not committed)
|   |   +-- nih_reporter/                     # NIH ExPORTER CSVs, one file per fiscal year
|   |   +-- retraction_watch/                 # Retraction Watch Database
|   +-- processed/                            # Pipeline outputs, read by R/analysis.R
|       +-- FINAL_Retractions_Costs_and_Pubs.csv  # One row per retracted article: grants, costs, publication counts
|       +-- Author_Funding_Matches.csv        # Retracted author -> grant -> fiscal-year funding
|       +-- annual_cpi.csv                    # Yearly CPI and inflation multipliers
|       +-- exclusion_counts.csv              # U.S. retractions removed by each scope rule
|       +-- NIH_yearly_totals.csv             # All NIH funding per fiscal year
|       +-- author_collision_flags.csv        # Name-collision flags per author   (build_collision_flags.R)
|       +-- author_grant_keep.csv             # Keep flag per author and grant    (build_collision_flags.R)
|       +-- author_matched_comparison.csv     # Authors vs similar NIH investigators (R/build_matched_comparison.R)
|       +-- MASTER_*.csv                      # Large intermediate tables (not committed)
|
+-- src/                                      # Python pipeline, steps 1-7 (see main.py)
+-- main.py                                   # Run pipeline steps from the command line or a menu
+-- build_collision_flags.R                   # Name-collision tables
|
+-- R/
|   +-- analysis.R                            # Every statistic of the article and the dashboard
|   +-- plot_theme.R                          # Colours and ggplot theme of the manuscripts
|   +-- build_matched_comparison.R            # Authors vs similar NIH investigators
|   +-- build_site_data.R                     # site/data/dashboard.json
|
+-- preprint.qmd                              # Main manuscript (renders to PDF, Word and HTML)
+-- supplementary_materials.qmd               # Supplementary materials
+-- references.bib, science.csl               # Bibliography and citation style
+-- changes.lua, reference.docx               # Show revised text, [text]{.rev}, in red (Word template)
|
+-- site/                                     # Dashboard (index.html) and Methods page (methods.html); plain SVG, no libraries
+-- shiny_redirect/, deploy_shiny.R           # Redirect from the old shinyapps.io address (deployed once)
+-- legacy/shiny_app/app.R                    # Former Shiny dashboard (unmaintained)
|
+-- .github/workflows/weekly_update.yml       # The weekly workflow
+-- requirements.txt, README.md, SETUP.md, LICENSE
```

A file-by-file description is in [proyect_structure.txt](proyect_structure.txt).

## Automated weekly workflow

Every Sunday at 06:00 UTC, `.github/workflows/weekly_update.yml`:

1. Downloads the latest Retraction Watch data and the NIH ExPORTER snapshot.
2. Runs the Python pipeline (`main.py --steps all`), querying PubMed for new articles.
3. Rebuilds the name-collision tables (`build_collision_flags.R`) and the comparison with other NIH investigators (`R/build_matched_comparison.R`).
4. Builds the dashboard data with the article's code (`R/build_site_data.R`).
5. Commits the updated `data/processed/*.csv` to the repository.
6. Publishes `site/` to GitHub Pages.

## Running it locally

### Requirements

- Python 3.11+ and the packages in `requirements.txt`
- R 4.3+ with `tidyverse`, `data.table`, `jsonlite` and `patchwork`
- [Quarto](https://quarto.org) to render the manuscripts
- An NCBI e-mail and API key (for PubMed)

### 1. Environment

```bash
pip install -r requirements.txt
```

Create a `.env` file in the project root:

```env
ENTREZ_EMAIL=your_email@example.com
ENTREZ_API_KEY=your_ncbi_api_key
```

### 2. Pipeline

```bash
python main.py --steps all
Rscript build_collision_flags.R
```

The first run needs the raw NIH files; see [SETUP.md](SETUP.md).

### 3. Manuscripts

```bash
quarto render preprint.qmd
quarto render supplementary_materials.qmd

# Word version with the revised text in red
quarto render preprint.qmd --to docx -M show-changes:true -o preprint_cambios.docx
```

### 4. Dashboard

```bash
Rscript R/build_site_data.R
python -m http.server 8000 --directory site
```

Then open <http://localhost:8000>.

## Additional documentation

[SETUP.md](SETUP.md) explains the one-time setup of the automation (secrets, GitHub Pages and the NIH raw-data release).
