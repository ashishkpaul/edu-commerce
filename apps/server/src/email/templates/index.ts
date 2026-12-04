/**
 * Email template registry.
 *
 * Templates are organized by type and resolved by MarketplaceTemplateLoader
 * using a fallback chain: channel-specific > marketplace > platform default.
 *
 * Template types:
 *   - seller-registration
 *   - seller-email-verification
 *   - seller-approved
 *   - seller-rejected
 *   - service-enquiry
 *
 * Partials:
 *   - header
 *   - footer
 */