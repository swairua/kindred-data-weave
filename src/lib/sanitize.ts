/**
 * XSS Protection utilities
 * React auto-escapes JSX content, but these helpers provide additional safety
 * for edge cases like dangerouslySetInnerHTML or when outputting to non-React contexts.
 */

/**
 * Sanitizes a string for safe HTML output
 * Removes potentially dangerous characters while preserving readability
 */
export const sanitizeHtml = (input: string): string => {
  if (!input) return "";
  return input
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#x27;")
    .replace(/\//g, "&#x2F;");
};

/**
 * Sanitizes a string for safe attribute output (e.g., in href, src)
 */
export const sanitizeAttribute = (input: string): string => {
  if (!input) return "";
  return input
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#x27;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
};

/**
 * Validates and sanitizes a URL for safe usage in href/src
 */
export const sanitizeUrl = (url: string): string => {
  if (!url) return "";
  const trimmed = url.trim();
  // Only allow http, https, mailto, tel protocols
  if (/^(https?|mailto|tel):/i.test(trimmed)) {
    return sanitizeAttribute(trimmed);
  }
  // Relative URLs
  if (trimmed.startsWith("/") || trimmed.startsWith("#")) {
    return sanitizeAttribute(trimmed);
  }
  return "";
};

/**
 * Sanitizes user input for display in text contexts
 * More permissive than sanitizeHtml but still safe for React JSX
 */
export const sanitizeDisplay = (input: string): string => {
  if (!input) return "";
  return input
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
};

/**
 * Strips all HTML tags from a string
 */
export const stripTags = (input: string): string => {
  if (!input) return "";
  return input.replace(/<[^>]*>/g, "");
};

/**
 * Safe wrapper for dangerouslySetInnerHTML
 * Only allows known safe CSS/HTML content
 */
export const safeInnerHTML = (content: string): { __html: string } => {
  return { __html: sanitizeHtml(content) };
};