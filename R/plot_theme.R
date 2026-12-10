# =============================================================================
# SHARED FIGURE STYLE for preprint.qmd and supplementary_materials.qmd
# (the website in site/ uses the same two colours in site/style.css).
# =============================================================================
library(ggplot2)  # theme_classic(), theme(), element_*()

# Orange = NIH-funded, green = not NIH-funded.
corporate_colors <- c("NIH Funded"     = "#d16b2a",   # orange
                      "Not NIH Funded" = "#00716f")   # green

# Base ggplot theme for every figure.
dashboard_theme <- theme_classic(base_size = 18) +                         # white background, no grid
  theme(
    legend.position    = "top",                                            # legend above the plot
    legend.title       = element_blank(),                                  # no legend title
    legend.text        = element_text(size = 20),                          # legend labels
    axis.title         = element_text(size = 20, face = "bold"),           # axis titles
    axis.text          = element_text(size = 18),                          # tick labels
    plot.background    = element_rect(fill = "transparent", color = NA),   # transparent canvas
    panel.background   = element_rect(fill = "transparent", color = NA),   # transparent panel
    panel.grid.major.y = element_line(color = "gray90", linewidth = 0.5)   # light horizontal grid
  )
