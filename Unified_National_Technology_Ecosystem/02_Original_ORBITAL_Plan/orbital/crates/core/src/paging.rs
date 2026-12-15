//! Pagination for list endpoints.

use serde::Serialize;

/// A bounded page request (1-based page numbers).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
pub struct PageRequest {
    page: u32,
    per_page: u32,
}

impl PageRequest {
    /// Upper bound on items per page, protecting the database from huge scans.
    pub const MAX_PER_PAGE: u32 = 200;
    /// Default items per page.
    pub const DEFAULT_PER_PAGE: u32 = 50;

    /// Builds a request, clamping out-of-range values to safe defaults.
    pub fn new(page: Option<u32>, per_page: Option<u32>) -> Self {
        Self {
            page: page.unwrap_or(1).max(1),
            per_page: per_page
                .unwrap_or(Self::DEFAULT_PER_PAGE)
                .clamp(1, Self::MAX_PER_PAGE),
        }
    }

    /// 1-based page number.
    pub const fn page(&self) -> u32 {
        self.page
    }

    /// Items per page.
    pub const fn per_page(&self) -> u32 {
        self.per_page
    }

    /// SQL `OFFSET`.
    pub fn offset(&self) -> i64 {
        i64::from(self.page - 1) * i64::from(self.per_page)
    }

    /// SQL `LIMIT`.
    pub fn limit(&self) -> i64 {
        i64::from(self.per_page)
    }
}

impl Default for PageRequest {
    fn default() -> Self {
        Self::new(None, None)
    }
}

/// One page of results.
#[derive(Clone, Debug, Serialize)]
pub struct Page<T> {
    /// Items on this page.
    pub items: Vec<T>,
    /// Total number of matching items.
    pub total: u64,
    /// 1-based page number.
    pub page: u32,
    /// Items per page.
    pub per_page: u32,
}

impl<T> Page<T> {
    /// Assembles a page from a request and its results.
    pub fn new(items: Vec<T>, total: u64, request: PageRequest) -> Self {
        Self {
            items,
            total,
            page: request.page(),
            per_page: request.per_page(),
        }
    }

    /// Number of pages (at least 1).
    pub fn total_pages(&self) -> u32 {
        let pages = self.total.div_ceil(u64::from(self.per_page.max(1)));
        u32::try_from(pages.max(1)).unwrap_or(u32::MAX)
    }

    /// Whether a later page exists.
    pub fn has_next(&self) -> bool {
        self.page < self.total_pages()
    }

    /// Whether an earlier page exists.
    pub fn has_previous(&self) -> bool {
        self.page > 1
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn clamps_and_computes_offsets() {
        let r = PageRequest::new(Some(0), Some(10_000));
        assert_eq!(r.page(), 1);
        assert_eq!(r.per_page(), PageRequest::MAX_PER_PAGE);
        let r = PageRequest::new(Some(3), Some(20));
        assert_eq!(r.offset(), 40);
        assert_eq!(r.limit(), 20);
    }

    #[test]
    fn page_navigation() {
        let p = Page::new(vec![1, 2], 45, PageRequest::new(Some(2), Some(20)));
        assert_eq!(p.total_pages(), 3);
        assert!(p.has_next());
        assert!(p.has_previous());
        let empty: Page<u8> = Page::new(vec![], 0, PageRequest::default());
        assert_eq!(empty.total_pages(), 1);
        assert!(!empty.has_next());
    }
}
