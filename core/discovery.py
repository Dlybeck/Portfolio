"""Authoritative public identity and search/social metadata."""

from __future__ import annotations

from dataclasses import dataclass

from core.notebook_content import JOBS
from core.portfolio import DOCUMENTS, PortfolioDocument


SITE_URL = "https://davidlybeck.com"
PRIMARY_TITLE = "David Lybeck | Innovation AI Developer"
PRIMARY_DESCRIPTION = (
    "David Lybeck is an Innovation AI Developer and software builder exploring "
    "AI, handwriting recognition, 3D design, tennis, and personal projects "
    "through an interactive portfolio."
)
SOCIAL_IMAGE_URL = f"{SITE_URL}/static/img/social/home-notebook.webp"


@dataclass(frozen=True, slots=True)
class DiscoveryMetadata:
    title: str
    description: str
    canonical_url: str
    social_image_url: str = SOCIAL_IMAGE_URL
    social_image_alt: str = "David Lybeck, Innovation AI Developer, and a notebook cover covered in stickers"


PERSON_SCHEMA = {
    "@context": "https://schema.org",
    "@type": "Person",
    "name": "David Lybeck",
    "url": f"{SITE_URL}/",
    "jobTitle": "Innovation AI Developer",
    "description": (
        "Innovation AI Developer at Denali Advanced Integration since August "
        "2025 and software builder behind an interactive personal portfolio."
    ),
    "worksFor": {
        "@type": "Organization",
        "name": "Denali Advanced Integration",
    },
    "alumniOf": {
        "@type": "CollegeOrUniversity",
        "name": "University of Puget Sound",
    },
    "sameAs": [
        "https://github.com/Dlybeck",
        "https://www.linkedin.com/in/davidlybeck/",
    ],
}


def metadata_for(document: PortfolioDocument | None = None) -> DiscoveryMetadata:
    if document is None:
        return DiscoveryMetadata(
            title=PRIMARY_TITLE,
            description=PRIMARY_DESCRIPTION,
            canonical_url=f"{SITE_URL}/",
        )

    return DiscoveryMetadata(
        title=f"{document.page_title} | David Lybeck",
        description=document.description,
        canonical_url=f"{SITE_URL}{document.route}",
    )


def _job_lines(job: dict) -> list[str]:
    if "places" in job:
        return [line for place in job["places"] for line in _job_lines(place)]
    return [f"- **{job['role']}, {job['org']}** ({job['when']}): {job['text']}"]


def llms_text() -> str:
    """The notebook as plain Markdown for AI tools (llmstxt.org), built from the same words as the pages."""
    lines = ["# David Lybeck", "", f"> {PRIMARY_DESCRIPTION}", "", PERSON_SCHEMA["description"], ""]
    lines += ["## Work", "", *(line for job in JOBS for line in _job_lines(job)), ""]
    lines += ["## Pages", ""]
    lines += [f"- [{d.page_title}]({SITE_URL}{d.route}): {d.description}" for d in DOCUMENTS]
    lines += ["", "## Elsewhere", "", *(f"- {url}" for url in PERSON_SCHEMA["sameAs"]), ""]
    return "\n".join(lines)
