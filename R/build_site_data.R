# =============================================================================
# BUILD THE DATA OF THE ONLINE DASHBOARD (site/data/dashboard.json)
# -----------------------------------------------------------------------------
# Every number comes from R/analysis.R, the code behind the manuscript, so the
# website and the article always agree. The static page in site/ only draws them.
# Run from the project root:  Rscript R/build_site_data.R
# =============================================================================
source("R/analysis.R")                     # all data, costs and author summaries
library(jsonlite)                          # write the JSON file read by site/app.js

out_file <- "site/data/dashboard.json"     # read by the website
dir.create(dirname(out_file), showWarnings = FALSE, recursive = TRUE)

# --- 1. Headline figures --------------------------------------------------------------
costs <- df_papers %>% filter(!is.na(attributed_cost_raw))     # papers with an attributed cost
cost_summary <- tibble(
  metric   = c("Mean", "Median", "First quartile", "Third quartile", "Total"),
  nominal  = c(mean(costs$attributed_cost_raw), median(costs$attributed_cost_raw),
               quantile(costs$attributed_cost_raw, 0.25), quantile(costs$attributed_cost_raw, 0.75),
               sum(costs$attributed_cost_raw)),                                    # as awarded
  adjusted = c(mean(costs$attributed_cost_adjusted, na.rm = TRUE),
               median(costs$attributed_cost_adjusted, na.rm = TRUE),
               quantile(costs$attributed_cost_adjusted, 0.25, na.rm = TRUE),
               quantile(costs$attributed_cost_adjusted, 0.75, na.rm = TRUE),
               sum(costs$attributed_cost_adjusted, na.rm = TRUE))                  # cpi_year dollars
)

headline <- list(
  data_date          = format(data_date, "%Y-%m-%d"),   # when the pipeline downloaded the data
  month_year         = month_year,                      # e.g. "September 2026"
  cpi_year           = cpi_year,                        # dollars are expressed in this year
  total_articles     = total_articles,                  # U.S. retracted articles
  nih_articles       = nih_articles,                    # ...linked to NIH dollars
  percent_funded     = percent_funded * 100,
  total_cost         = total_cost,                      # attributed cost, cpi_year $
  total_cost_nominal = total_cost_nominal,              # attributed cost, nominal $
  mean_cost          = mean_cost,                       # per article, cpi_year $
  pct_of_nih_funding = pct_of_nih_funding,              # attributed funding, % of all NIH funding
  nih_total_funding  = nih_total_funding,               # all NIH funding, nominal $
  nih_first_fy       = nih_first_fy,                    # fiscal years it covers
  nih_last_fy        = nih_last_fy,
  n_unique_grants    = n_unique_grants,                 # distinct grants behind the papers
  total_cost_unique_grants   = total_cost_unique_grants,
  pct_personal_of_grants     = pct_personal_of_grants,
  n_grants_personal_pi       = n_grants_personal_pi,     # personal grants held by the authors
  total_cost_personal_pi     = total_cost_personal_pi,
  total_cost_personal_pi_adj = total_cost_personal_pi_adj,
  nih_median_lag     = nih_lag$median_lag,              # median years to retraction
  oth_median_lag     = oth_lag$median_lag,
  lag_test_p         = nih_lag_test$p.value
)

# --- 2. Article characteristics ----------------------------------------------------------
by_year <- function(year_col) {                          # articles per year and funding status
  df_papers %>%
    filter({{ year_col }} >= 1980) %>%                   # same window as Figure 2
    count(year = {{ year_col }}, status = Funding_Status, name = "n")
}
lag_counts <- valid_lag_data %>% count(lag = retraction_lag, status = Funding_Status, name = "n")

share_by_group <- function(paper_table, label_col) {    # % of each funding group per category
  paper_table %>%
    count(label = {{ label_col }}, status = Funding_Status, name = "n") %>%
    left_join(group_sizes, by = c("status" = "Funding_Status")) %>%
    mutate(pct = n / n_group * 100) %>%                  # share of that group's papers
    select(label, status, n, pct)
}

articles <- list(
  publication_year = by_year(Publication_Year),
  retraction_year  = by_year(Retraction_Year),
  lag              = lag_counts,
  reasons          = share_by_group(paper_reasons, Category),
  domains          = share_by_group(paper_domains, Domain),
  publishers       = paper_publishers %>%
    filter(Publisher_Group %in% top_publishers) %>%      # 20 largest groups
    count(label = Publisher_Group, status = Funding_Status, name = "n"),
  group_sizes      = as.list(deframe(group_sizes))       # papers per funding group (named)
)

# --- 3. Funding of the authors of retracted articles, for three groups of authors ---------
cohort_json <- function(result, label, matched) {        # matched = row of the comparison with other investigators
  box <- function(change_col) {                          # boxplot numbers per year offset
    result$year_grid %>%
      group_by(year = diff_retracted) %>%
      summarise(p10 = quantile({{ change_col }}, 0.10), p25 = quantile({{ change_col }}, 0.25),
                p50 = median({{ change_col }}),           p75 = quantile({{ change_col }}, 0.75),
                p90 = quantile({{ change_col }}, 0.90),   mean = mean({{ change_col }}),
                .groups = "drop")
  }
  list(
    label            = label,
    n_authors        = result$n_authors,
    median_pre       = result$median_pre,       median_post      = result$median_post,
    mean_pre         = result$mean_pre,         mean_post        = result$mean_post,
    pct_change       = result$pct_change,
    n_both           = result$n_both,           # authors funded in both periods...
    median_both_pre  = result$median_both_pre,  # ...their median before
    median_both_post = result$median_both_post, # ...and after
    funding_p        = result$funding_test$p.value,
    n_funded_pre     = result$n_funded_pre,     n_funded_post    = result$n_funded_post,
    pct_funded_pre   = result$pct_funded_pre,   pct_funded_post  = result$pct_funded_post,
    funded_chisq     = unname(result$funded_test$statistic),
    funded_p         = result$funded_test$p.value,
    n_lost_all       = result$n_lost_all,       lost_all_pct     = result$lost_all_pct,
    n_gained         = result$n_gained,         gained_pct       = result$gained_pct,
    mean_grants_pre  = result$mean_grants_pre,  mean_grants_post = result$mean_grants_post,
    grants_p         = result$grants_test$p.value,
    grants_pooled_pre  = result$grants_pooled_pre,
    grants_pooled_post = result$grants_pooled_post,
    kept_pct         = matched$kept,            # % of the authors funded before who still are after
    comparable_pct   = matched$comparable,      # ...and of similar NIH investigators without retractions
    funding_box      = box(Funding_Change),     # Figure 1 A/C
    grants_box       = box(Grants_Change)       # Figure 1 B/D
  )
}

authors <- list(
  window   = list(first = earliest_retraction_year, last = retraction_cutoff_year,
                  first_fy = exporter_first_fy, latest_fy = latest_fiscal_year),
  n_collision_authors = n_collision_authors,
  cohorts  = list(
    all    = cohort_json(full_cohort, "All authors", cmp_all),
    single = cohort_json(summarise_authors(filter(df_authors_cohort, Num_Retractions == 1)),
                         "1 retracted paper", cmp_one),
    multi  = cohort_json(multi_retraction, "More than 1 retracted paper", cmp_multi)
  ),
  # Share still funded after the retraction, next to similar NIH investigators without retractions.
  comparison = comparison_table %>%
    mutate(id = c("all", "single", "multi", "middle")) %>%   # same keys as the cohorts, plus middle authors
    select(id, n, n_comp, kept, comparable, diff, low, high, p),  # one row per group of authors
  middle_p = middle_test$p.value                              # first/last vs middle authors (Welch)
)

# --- 4. Write ---------------------------------------------------------------------------
write_json(list(headline = headline, cost_summary = cost_summary,
                articles = articles, authors = authors),
           out_file, auto_unbox = TRUE, digits = NA, pretty = FALSE)   # full precision
cat("Wrote", out_file, "(", round(file.size(out_file) / 1024), "KB )\n")
