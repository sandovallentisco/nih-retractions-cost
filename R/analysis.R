# =============================================================================
# SHARED ANALYSIS: every number reported in the manuscript, the supplement and
# the online dashboard is computed here, once.
# -----------------------------------------------------------------------------
# Used by:  preprint.qmd, supplementary_materials.qmd and R/build_site_data.R
# Run from: the project root (paths below are relative to it), e.g.
#           source("R/analysis.R")
# Inputs:   the CSVs in data/processed/ written by the Python pipeline (src/)
#           and by build_collision_flags.R
# =============================================================================
suppressPackageStartupMessages({
  library(tidyverse)  # dplyr, tidyr, readr, stringr, purrr, ggplot2 and lubridate
  library(scales)     # dollar(), comma() and number formats
})

# =============================================================================
# 0. TEXT HELPERS (turn numbers into text for the manuscript and the website)
# =============================================================================
Sys.setlocale("LC_TIME", "C")                                                  # English month names
dollar_short <- label_dollar(accuracy = 0.01, scale_cut = cut_short_scale())  # 4.04e9 -> "$4.04B"
# "$" written as "\$": a bare "$" followed by inline math would be read by pandoc as math.
dollar_esc <- function(x) sub("$", "\\$", dollar(x, accuracy = 1), fixed = TRUE)
fmt_p <- function(p) {                                                        # p-value as text
  if (is.na(p)) return("NA")                                                  # no test result
  if (p < 0.001) "p < 0.001" else sprintf("p = %.3f", p)                      # 3 decimals or "< 0.001"
}
# Test statistic + p-value: V (paired Wilcoxon) or W (rank-sum), and chi-squared(df) for McNemar.
wilcox_stat  <- function(t) sprintf("$%s$ = %s, %s", names(t$statistic),
                                    comma(round(unname(t$statistic))), fmt_p(t$p.value))
mcnemar_stat <- function(t) sprintf("$\\chi^2$(%d) = %.1f, %s", unname(t$parameter),
                                    unname(t$statistic), fmt_p(t$p.value))

# =============================================================================
# 1. LOAD DATA
# =============================================================================
data_dir <- "data/processed"                                           # pipeline outputs

# CPI: Inflation_Multiplier = CPI(latest year) / CPI(year); multiplying converts a year's
# dollars into latest-year dollars. fetched_at records when the weekly pipeline ran.
annual_cpi <- read_csv(file.path(data_dir, "annual_cpi.csv"), show_col_types = FALSE) %>%
  select(Fiscal_Year, Inflation_Multiplier, fetched_at)               # keep only what we use
cpi_year   <- max(annual_cpi$Fiscal_Year)                              # dollars are expressed in this year
data_date  <- as_date(max(annual_cpi$fetched_at))                      # day the data were downloaded
month_year <- format(data_date, "%B %Y")                               # e.g. "September 2026"
cpi_lookup <- select(annual_cpi, Fiscal_Year, Inflation_Multiplier)    # small table for joins

# Retracted papers: one row per Retraction Watch record with a U.S. affiliation.
df_papers <- read_csv(file.path(data_dir, "FINAL_Retractions_Costs_and_Pubs.csv"),
                      show_col_types = FALSE) %>%
  rename(Record_ID = `Record ID`) %>%                                   # name without a space
  mutate(
    Publication_Year = year(mdy_hm(OriginalPaperDate)),                 # "6/2/2017 0:00" -> 2017
    Retraction_Year  = year(mdy_hm(RetractionDate)),                    # year of the retraction notice
    retraction_lag   = Retraction_Year - Publication_Year,              # years between the two
    Funding_Status   = if_else(coalesce(Total_NIH_Funding_Cost, 0) > 0, # linked to any NIH dollars?
                               "NIH Funded", "Not NIH Funded")
  ) %>%
  left_join(cpi_lookup, by = c("Publication_Year" = "Fiscal_Year"))     # CPI multiplier of the publication year

# Retracted authors: each first/last author of a retracted paper, linked by name to the NIH
# grants they held as PI, one row per (author, paper, grant, fiscal year).
df_authors_raw  <- read_csv(file.path(data_dir, "Author_Funding_Matches.csv"), show_col_types = FALSE)
# Name-collision files (build_collision_flags.R): when an author's name matches several NIH
# investigators, only the grants of the one at the paper's institution are kept.
grant_keep      <- read_csv(file.path(data_dir, "author_grant_keep.csv"), show_col_types = FALSE)
collision_flags <- read_csv(file.path(data_dir, "author_collision_flags.csv"), show_col_types = FALSE)

# =============================================================================
# 2. DIRECT COST TO THE NIH
# =============================================================================
# --- 2.1 One row per (paper, grant) ------------------------------------------------
# Three ";"-separated fields are aligned position by position on each paper row:
#   Funding_Info_cleaned        grant IDs (IC + serial), e.g. "CA203737; HL126711"
#   Individual_NIH_Grant_Costs  each grant's total award over all fiscal years (nominal $)
#   Individual_Grant_Pub_Counts each grant's number of PubMed-indexed publications
paper_grants <- df_papers %>%
  filter(Funding_Status == "NIH Funded") %>%                                # papers with NIH dollars
  select(Record_ID, Inflation_Multiplier,                                   # paper id and its CPI multiplier
         grant      = Funding_Info_cleaned,                                 # renamed for readability
         grant_cost = Individual_NIH_Grant_Costs,
         grant_pubs = Individual_Grant_Pub_Counts) %>%
  separate_longer_delim(c(grant, grant_cost, grant_pubs), delim = ";") %>%  # split the 3 lists in parallel
  mutate(grant      = str_trim(grant),                                      # " HL126711" -> "HL126711"
         grant_cost = as.numeric(grant_cost),                               # text -> dollars (nominal)
         grant_pubs = as.numeric(grant_pubs))                               # text -> number of papers

# --- 2.2 Attributed cost per paper ------------------------------------------------
# A grant's award is shared equally by the papers it produced (grant_cost / grant_pubs).
# A paper's attributed cost is the SUM of its shares over every grant it cites, as in
# Stern et al. 2014. Grants with fewer than `min_pubs` PubMed-indexed papers are left out
# (min_pubs = 1 drops only grants with 0 papers, which cannot be shared out).
attributed_costs <- function(min_pubs = 1) {
  paper_grants %>%
    filter(grant_cost > 0, grant_pubs >= min_pubs) %>%               # dollars and a usable denominator
    mutate(share = grant_cost / grant_pubs) %>%                      # this paper's share of this grant
    group_by(Record_ID, Inflation_Multiplier) %>%                    # back to one row per paper
    summarise(attributed_cost_raw = sum(share), .groups = "drop") %>%  # add the shares of all its grants
    mutate(attributed_cost_adjusted = attributed_cost_raw * Inflation_Multiplier)  # cpi_year dollars
}

df_papers <- df_papers %>%
  left_join(select(attributed_costs(), Record_ID, attributed_cost_raw, attributed_cost_adjusted),
            by = "Record_ID")                                         # NA for papers without NIH dollars

# Headline numbers (means and sums are over papers with an attributed cost).
total_articles     <- nrow(df_papers)                                         # U.S. retracted papers
nih_articles       <- sum(df_papers$Funding_Status == "NIH Funded")           # ...linked to NIH dollars
percent_funded     <- nih_articles / total_articles                           # share NIH-funded
mean_cost_nominal  <- mean(df_papers$attributed_cost_raw,      na.rm = TRUE)  # mean per paper, nominal $
mean_cost          <- mean(df_papers$attributed_cost_adjusted, na.rm = TRUE)  # mean per paper, cpi_year $
total_cost_nominal <- sum(df_papers$attributed_cost_raw,       na.rm = TRUE)  # total, nominal $
total_cost         <- sum(df_papers$attributed_cost_adjusted,  na.rm = TRUE)  # total, cpi_year $

# Grants that could not be shared out (0 PubMed papers) and grants excluded in the pipeline
# because they were first funded after the paper was published (step 4, src/funding_cleaner_linker.py).
n_grants_zero_pubs <- paper_grants %>% filter(grant_cost > 0, grant_pubs == 0) %>%
  distinct(grant) %>% nrow()                                          # distinct grants with 0 papers
postpub_links <- df_papers %>%
  select(Record_ID, grant = Excluded_Post_Publication_Grants) %>%     # ";"-separated list per paper
  filter(!is.na(grant), grant != "") %>%                              # papers with at least one
  separate_longer_delim(grant, delim = ";")                           # one row per excluded link
n_postpub_links  <- nrow(postpub_links)                               # excluded paper-grant links
n_postpub_papers <- n_distinct(postpub_links$Record_ID)               # papers affected

# --- 2.3 Distinct grants behind retracted papers, each counted ONCE ----------------
unique_grants <- paper_grants %>%
  filter(grant_cost > 0) %>%                                   # IDs found in NIH ExPORTER with dollars
  group_by(grant) %>%                                          # one row per distinct grant
  summarise(n_award_values = n_distinct(grant_cost),           # a grant has ONE award in every paper
            grant_cost = first(grant_cost),                    # its total award (nominal $)
            # A grant has no single base year: use the mean CPI multiplier of the papers citing it.
            mult = mean(Inflation_Multiplier, na.rm = TRUE),
            .groups = "drop") %>%
  mutate(mult = if_else(is.finite(mult), mult,                 # grants cited only by undated papers...
                        mean(mult[is.finite(mult)])))          # ...get the overall mean multiplier
stopifnot(all(unique_grants$n_award_values == 1))              # sanity check of the input data

n_unique_grants          <- nrow(unique_grants)                # number of distinct NIH grants
total_cost_unique_grants <- sum(unique_grants$grant_cost)      # their total award, nominal $

# --- 2.4 Personal (investigator) vs institutional grants -----------------------------
# The activity code (R01, P30, ...) is not in the cleaned IDs but is in the raw PubMed text,
# e.g. "NCI NIH HHS (R01 CA203737)". Pattern: activity code | IC letters | serial number.
code_pattern <- "([A-Z][A-Z0-9]{2})\\s*([A-Z]{2})([0-9]{4,})"

codes_from_papers <- df_papers %>%
  filter(Funding_Status == "NIH Funded") %>%                            # same papers as above
  pull(Funding_Info) %>%                                                # raw PubMed grant text
  str_match_all(code_pattern) %>%                                       # every grant number, per paper
  map(\(m) tibble(grant = str_c(m[, 3], m[, 4]), activity = m[, 2])) %>%  # IC + serial, and its code
  list_rbind() %>%                                                      # stack all papers
  filter(!is.na(activity)) %>%                                          # drop papers with no match
  distinct(grant, activity) %>%                                         # unique (grant, code) pairs
  summarise(act_papers = first(activity), .by = grant)                  # first code seen per grant

# Fallback: the full grant number in the authors file (e.g. "K08HL086671").
codes_from_authors <- df_authors_raw %>%
  distinct(Grant_ID) %>%                                                # each grant number once
  extract(Grant_ID, into = c("act_authors", "ic", "serial"),            # split it into its 3 parts
          regex = code_pattern) %>%
  filter(!is.na(act_authors)) %>%                                       # unparseable numbers out
  mutate(grant = str_c(ic, serial)) %>%                                 # IC + serial = grant id
  distinct(grant, act_authors) %>%                                      # unique (grant, code) pairs
  summarise(act_authors = first(act_authors), .by = grant)              # first code seen per grant

# Personal = research, career or fellowship codes (R, K, F) and NIH Director's individual awards,
# minus the R/K mechanisms that fund institutions, companies or education (see Supplement).
institutional_rk <- c("K12", "KL2", "R24", "R25", "R41", "R42", "R43", "R44", "RL1")
director_awards  <- c("DP1", "DP2", "DP5")

grants_typed <- unique_grants %>%
  left_join(codes_from_papers,  by = "grant") %>%                       # code from the paper text
  left_join(codes_from_authors, by = "grant") %>%                       # ...or from the authors file
  mutate(activity = toupper(coalesce(act_papers, act_authors)),         # preferred code
         personal = (str_detect(activity, "^[RKF]") & !activity %in% institutional_rk) |
                    activity %in% director_awards,                      # personal by the rule above
         personal = coalesce(personal, FALSE))                          # unknown code -> not personal

pct_dollars_coded      <- sum(grants_typed$grant_cost[!is.na(grants_typed$activity)]) /
                          total_cost_unique_grants * 100                # dollars with a known code
pct_personal_of_grants <- sum(grants_typed$grant_cost[grants_typed$personal]) /
                          total_cost_unique_grants * 100                # dollars in personal grants

# --- 2.5 Personal grants held as PI by a first/last author of THAT SAME paper ----------
# A grant counts when (a) a first/last author of a retracted paper is its PI, (b) that same paper
# cites it, and (c) the link survives the name-collision filter used in the author analysis.
pi_paper_grants <- df_authors_raw %>%
  left_join(grant_keep, by = c("Original_Author_Name", "Grant_ID")) %>%   # collision flag
  filter(coalesce(keep_consequences, TRUE)) %>%                           # drop same-name others' grants
  transmute(Record_ID,                                                    # the retracted paper
            grant = str_extract(Grant_ID, "[A-Z]{2}[0-9]{4,}$")) %>%      # "K08HL086671" -> "HL086671"
  distinct() %>%                                                          # one row per (paper, grant)
  semi_join(paper_grants, by = c("Record_ID", "grant"))                   # the same paper cites it

pi_personal <- grants_typed %>%
  filter(personal, grant %in% pi_paper_grants$grant)                      # personal AND held by the author

n_grants_personal_pi       <- nrow(pi_personal)                           # number of such grants
total_cost_personal_pi     <- sum(pi_personal$grant_cost)                 # nominal $
total_cost_personal_pi_adj <- sum(pi_personal$grant_cost * pi_personal$mult)  # cpi_year $

# --- 2.6 Reference values for the text ----------------------------------------------
nih_annual_budget <- 47e9        # current annual NIH budget (US$)
stern2014_nominal <- 46.9e6      # Stern et al. 2014: $46.9M nominal (about $58M in 2012 dollars)
pct_of_budget     <- total_cost / nih_annual_budget * 100   # cpi_year $ vs one year of budget
times_stern       <- total_cost_nominal / stern2014_nominal # nominal vs nominal

# =============================================================================
# 3. TIME TO RETRACTION (years between publication and retraction)
# =============================================================================
valid_lag_data <- df_papers %>%
  filter(retraction_lag >= 0)                          # drops missing and negative lags

lag_means <- valid_lag_data %>%
  group_by(Funding_Status) %>%                         # NIH-funded vs not
  summarise(mean_lag = mean(retraction_lag))           # mean years to retraction

nih_mean_lag_val <- round(lag_means$mean_lag[lag_means$Funding_Status == "NIH Funded"], 2)
oth_mean_lag_val <- round(lag_means$mean_lag[lag_means$Funding_Status == "Not NIH Funded"], 2)

# Mann-Whitney (Wilcoxon rank-sum) test: are lags longer in one group?
nih_lag_test  <- wilcox.test(retraction_lag ~ Funding_Status, data = valid_lag_data, exact = FALSE)
nih_lag_p_txt <- wilcox_stat(nih_lag_test)             # "W = ..., p ..." for the text

# =============================================================================
# 4. ARTICLE CHARACTERISTICS (retraction reasons, scientific domains, publishers)
# =============================================================================
# Broad reason categories: each raw Retraction Watch label maps to at most one category; a paper
# may list several labels, so categories are not mutually exclusive.
reason_clusters <- list(
  "Data & image fabrication / manipulation" = c("Duplication of/in Image", "Manipulation of Images", "Falsification/Fabrication of Image", "Concerns/Issues about Image", "Plagiarism of Image", "Unreliable Image", "Falsification/Fabrication of Data", "Falsification/Fabrication of Results"),
  "Formal misconduct investigation"        = c("Investigation by Company/Institution", "Investigation by ORI", "Investigation by Third Party", "Misconduct - Official Investigation(s) and/or Finding(s)", "Misconduct by Author"),
  "Reliability / reproducibility concerns" = c("Unreliable Results and/or Conclusions", "Unreliable Data", "Concerns/Issues about Data", "Concerns/Issues about Results and/or Conclusions", "Results Not Reproducible", "Original Data and/or Images not Provided and/or not Available"),
  "Plagiarism / duplicate publication"     = c("Plagiarism of/in Article", "Plagiarism of Text", "Plagiarism of Data", "Duplication of/in Article", "Duplication of Text", "Euphemisms for Plagiarism", "Euphemisms for Duplication", "Duplication of Data"),
  "Honest error"                           = c("Error in Data", "Error in Analyses", "Error in Results and/or Conclusions", "Error in Methods", "Error in Image"),
  "Paper mill / compromised peer review / AI generated content" = c("Compromised Peer Review", "Concerns/Issues about Peer Review", "Paper Mill", "False/Forged Authorship", "False/Forged Affiliation", "Computer-Aided Content or Computer-Generated Content")
)
reason_lookup <- enframe(reason_clusters, name = "Category", value = "Reason") %>%
  unnest(Reason)                                                     # one row per (category, raw label)

# One row per (paper, reason category).
paper_reasons <- df_papers %>%
  select(Record_ID, Funding_Status, retraction_lag, Reason) %>%
  separate_longer_delim(Reason, delim = ";") %>%                     # one row per raw label
  mutate(Reason = str_trim(Reason)) %>%                              # drop stray spaces
  inner_join(reason_lookup, by = "Reason") %>%                       # labels outside the categories drop out
  distinct(Record_ID, Funding_Status, retraction_lag, Category)      # each category once per paper

# Share of papers of each funding group that list each category, and the category's median lag.
group_sizes <- count(df_papers, Funding_Status, name = "n_group")    # papers per funding group
reason_table <- paper_reasons %>%
  count(Category, Funding_Status) %>%                                # papers per category and group
  left_join(group_sizes, by = "Funding_Status") %>%
  mutate(pct = n / n_group * 100) %>%                                # % of the group
  left_join(paper_reasons %>%
              filter(retraction_lag >= 0) %>%                        # valid lags only
              summarise(median_lag = median(retraction_lag), .by = Category),
            by = "Category")

# "Formal misconduct investigation" is a pathway, not a defect: how often does it co-occur?
misconduct_ids <- paper_reasons %>%
  filter(Category == "Formal misconduct investigation") %>% distinct(Record_ID)
pct_misconduct_with_other <- paper_reasons %>%
  semi_join(misconduct_ids, by = "Record_ID") %>%                    # those papers...
  filter(Category != "Formal misconduct investigation") %>%          # ...with another category
  summarise(pct = n_distinct(Record_ID) / nrow(misconduct_ids) * 100) %>% pull(pct)

# Scientific domains: the Subject field carries acronyms such as "(HSC)".
domain_names <- c("(B/T)" = "Business & Technology", "(BLS)" = "Biological Sciences",
                  "(ENV)" = "Environmental Sciences", "(HSC)" = "Health Sciences",
                  "(HUM)" = "Humanities", "(PHY)" = "Physical Sciences", "(SOC)" = "Social Sciences")
paper_domains <- df_papers %>%
  select(Record_ID, Funding_Status, Subject) %>%
  separate_longer_delim(Subject, delim = ";") %>%                    # one row per subject
  mutate(Domain = domain_names[str_extract(str_trim(Subject), "^\\([^)]+\\)")]) %>%  # acronym -> name
  filter(!is.na(Domain)) %>%                                         # unknown acronyms out
  distinct(Record_ID, Funding_Status, Domain)                        # each domain once per paper

# Publishers grouped by parent company (Hindawi shown apart from Wiley).
publisher_group <- function(publisher) {
  case_when(
    str_detect(publisher, "(?i)Hindawi")                                         ~ "Hindawi (Wiley)",
    str_detect(publisher, "(?i)Springer|Nature|BioMed Central|BMC|Palgrave")     ~ "Springer Nature",
    str_detect(publisher, "(?i)Elsevier|Cell Press|Lancet|Pergamon")             ~ "Elsevier",
    str_detect(publisher, "(?i)Wiley")                                           ~ "Wiley (excl. Hindawi)",
    str_detect(publisher, "(?i)Taylor & Francis|Taylor and Francis|Routledge|Dove Medical") ~ "Taylor & Francis",
    str_detect(publisher, "(?i)SAGE")                                            ~ "SAGE Publications",
    str_detect(publisher, "(?i)IEEE")                                            ~ "IEEE",
    str_detect(publisher, "(?i)MDPI")                                            ~ "MDPI",
    str_detect(publisher, "(?i)Frontiers")                                       ~ "Frontiers",
    str_detect(publisher, "(?i)Public Library of Science|PLOS|PLoS")             ~ "PLOS",
    str_detect(publisher, "(?i)Oxford University Press|OUP")                     ~ "Oxford University Press",
    str_detect(publisher, "(?i)Cambridge University Press|CUP")                  ~ "Cambridge University Press",
    TRUE                                                                         ~ publisher
  )
}
paper_publishers <- df_papers %>%
  mutate(Publisher = str_trim(Publisher)) %>%
  filter(!is.na(Publisher), Publisher != "") %>%                     # papers with a publisher
  transmute(Record_ID, Funding_Status, Publisher_Group = publisher_group(Publisher))
top_publishers <- paper_publishers %>%
  count(Publisher_Group, sort = TRUE) %>% slice_head(n = 20) %>% pull(Publisher_Group)  # 20 largest

# =============================================================================
# 5. CONSEQUENCES TO RETRACTED AUTHORS
# =============================================================================
# Each author's NIH funding is followed around their FIRST retraction, using
# diff_retracted = fiscal year - first retraction year:
#   pre period = years -3, -2, -1  |  post period = years +1, +2, +3  |  year 0 excluded.
# All dollar amounts are in cpi_year dollars.

# --- 5.1 One row per author --------------------------------------------------------
author_info <- df_authors_raw %>%
  group_by(Original_Author_Name) %>%                                  # one row per author
  summarise(Num_Retractions       = n_distinct(Record_ID),            # retracted papers as first/last author
            First_Retraction_Year = min(Retraction_Year, na.rm = TRUE),  # anchor of the timeline
            .groups = "drop")

# --- 5.2 Cohort: both 3-year windows must fall inside the ExPORTER years ------------
exporter_first_fy        <- 1985                              # first fiscal year in NIH ExPORTER
latest_fiscal_year       <- max(df_authors_raw$Fiscal_Year)   # most recent fiscal year in the data
earliest_retraction_year <- exporter_first_fy + 3             # so that year -3 is observable
retraction_cutoff_year   <- latest_fiscal_year - 3            # so that year +3 is observable

# One row per author, grant and fiscal year for the cohort. collision_filter = TRUE applies the
# name-collision correction (main analysis); FALSE keeps every same-name grant (sensitivity).
author_grant_years <- function(collision_filter = TRUE) {
  rows <- df_authors_raw %>%
    left_join(grant_keep, by = c("Original_Author_Name", "Grant_ID"))       # collision flag per grant
  if (collision_filter) rows <- filter(rows, coalesce(keep_consequences, TRUE))  # keep the real person's grants
  rows %>%
    distinct(Original_Author_Name, Grant_ID, Fiscal_Year, Funding_Amount) %>%  # drop copies made per paper
    left_join(author_info, by = "Original_Author_Name") %>%                 # first retraction year, n papers
    filter(between(First_Retraction_Year, earliest_retraction_year,         # observable windows only
                   retraction_cutoff_year)) %>%
    left_join(cpi_lookup, by = "Fiscal_Year") %>%                           # CPI of the fiscal year
    mutate(diff_retracted   = Fiscal_Year - First_Retraction_Year,          # years from first retraction
           Funding_Adjusted = Funding_Amount * Inflation_Multiplier,        # cpi_year dollars
           active           = coalesce(Funding_Amount, 0) > 0)              # grant carried NIH dollars that year
}
df_authors_cohort <- author_grant_years(collision_filter = TRUE)    # main analysis

n_collision_authors <- sum(collision_flags$n_pi_id > 1)             # names matching >1 NIH investigator

# --- 5.3 Same summaries and tests for any group of authors ----------------------------
window_years <- c(-3:-1, 1:3)                                       # year 0 belongs to neither period

summarise_authors <- function(cohort) {
  # (a) Per author and period: mean annual funding and number of distinct funded grants.
  by_period <- cohort %>%
    filter(diff_retracted %in% window_years) %>%                          # the two 3-year windows
    mutate(Period = if_else(diff_retracted < 0, "Pre", "Post")) %>%       # label each year
    group_by(Original_Author_Name, Period) %>%
    summarise(Annual_Funding = sum(Funding_Adjusted, na.rm = TRUE) / 3,   # mean dollars per year
              Grants         = n_distinct(Grant_ID[active]),              # distinct funded grants
              .groups = "drop")

  per_author <- cohort %>%
    distinct(Original_Author_Name, Num_Retractions) %>%                   # EVERY cohort author...
    left_join(pivot_wider(by_period, names_from = Period,                 # ...with Pre/Post columns
                          values_from = c(Annual_Funding, Grants)),
              by = "Original_Author_Name") %>%
    mutate(across(c(starts_with("Annual_Funding"), starts_with("Grants")),
                  \(x) replace_na(x, 0)))                                 # no rows in a period = $0, 0 grants

  # (b) Paired tests: each author is compared with themself before vs after.
  test_funding <- wilcox.test(per_author$Annual_Funding_Pre, per_author$Annual_Funding_Post,
                              paired = TRUE, exact = FALSE)               # change in dollars
  test_grants  <- wilcox.test(per_author$Grants_Pre, per_author$Grants_Post,
                              paired = TRUE, exact = FALSE)               # change in funded grants
  funded_pre   <- factor(per_author$Annual_Funding_Pre  > 0, levels = c(FALSE, TRUE))  # any funding before?
  funded_post  <- factor(per_author$Annual_Funding_Post > 0, levels = c(FALSE, TRUE))  # any funding after?
  test_funded  <- mcnemar.test(table(funded_pre, funded_post))            # change in that share

  # (c) Pooled count of distinct funded grants across all authors, per period.
  pooled_grants <- cohort %>%
    filter(diff_retracted %in% window_years, active) %>%                  # funded grant-years in the windows
    mutate(Period = if_else(diff_retracted < 0, "Pre", "Post")) %>%
    summarise(n = n_distinct(Grant_ID), .by = Period) %>%                 # distinct grants per period
    deframe()                                                             # named vector c(Pre = , Post = )

  # (d) Year by year (-3..+3), each author's change relative to their own year -3 (Figure 1).
  year_grid <- cohort %>%
    filter(between(diff_retracted, -3, 3)) %>%                            # the 7-year window
    group_by(Original_Author_Name, diff_retracted) %>%
    summarise(Funding = sum(Funding_Adjusted, na.rm = TRUE),              # dollars that year
              Grants  = n_distinct(Grant_ID[active]),                     # funded grants that year
              .groups = "drop") %>%
    complete(Original_Author_Name = unique(cohort$Original_Author_Name),  # every author...
             diff_retracted = -3:3,                                       # ...in every year,
             fill = list(Funding = 0, Grants = 0)) %>%                    # with 0 when nothing was held
    group_by(Original_Author_Name) %>%
    mutate(Funding_Change = Funding - Funding[diff_retracted == -3],      # difference vs year -3
           Grants_Change  = Grants  - Grants[diff_retracted == -3]) %>%
    ungroup()

  # (e) Everything the text, the figures and the website need, in one list.
  per_author %>%
    summarise(n_authors        = n(),                                                  # cohort size
              median_pre       = median(Annual_Funding_Pre),                           # median $/year before
              median_post      = median(Annual_Funding_Post),                          # median $/year after
              mean_pre         = mean(Annual_Funding_Pre),                             # mean $/year before
              mean_post        = mean(Annual_Funding_Post),                            # mean $/year after
              n_funded_pre     = sum(Annual_Funding_Pre  > 0),                         # authors with funding before
              n_funded_post    = sum(Annual_Funding_Post > 0),                         # ...and after
              pct_funded_pre   = mean(Annual_Funding_Pre  > 0) * 100,                  # % with any funding before
              pct_funded_post  = mean(Annual_Funding_Post > 0) * 100,                  # % with any funding after
              n_lost_all       = sum(Annual_Funding_Pre > 0 & Annual_Funding_Post == 0),  # funded before, none after
              n_gained         = sum(Annual_Funding_Pre == 0 & Annual_Funding_Post > 0),  # none before, funded after
              mean_grants_pre  = mean(Grants_Pre),                                     # funded grants per author, before
              mean_grants_post = mean(Grants_Post)) %>%                                # ...and after
    mutate(lost_all_pct = n_lost_all / n_funded_pre * 100,                             # % of previously funded
           gained_pct   = n_gained / n_authors * 100,                                  # % of the whole cohort
           pct_change   = if_else(median_pre > 0,                                      # % change in the median
                                  (median_post - median_pre) / median_pre * 100, NA_real_)) %>%
    as.list() %>%
    c(list(funding_test      = test_funding,                                           # full test objects
           grants_test       = test_grants,
           funded_test       = test_funded,
           funding_test_txt  = wilcox_stat(test_funding),                              # "V = ..., p = ..."
           grants_test_txt   = wilcox_stat(test_grants),
           funded_test_txt   = mcnemar_stat(test_funded),                              # "chi2(1) = ..., p = ..."
           grants_pooled_pre  = pooled_grants[["Pre"]],                                # distinct grants, pooled
           grants_pooled_post = pooled_grants[["Post"]],
           pct_change_grants = (pooled_grants[["Post"]] - pooled_grants[["Pre"]]) /
                               pooled_grants[["Pre"]] * 100,                           # pooled % change
           per_author        = per_author,
           year_grid         = year_grid))
}

# --- 5.4 Results: all authors, and authors with more than one retracted paper ---------
full_cohort      <- summarise_authors(df_authors_cohort)
multi_retraction <- summarise_authors(filter(df_authors_cohort, Num_Retractions > 1))
