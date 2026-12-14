"""Open a song tool group through its visible disclosure button."""

from playwright.sync_api import expect


def _open(page, group, other):
    button = page.locator(group)
    if button.get_attribute("aria-expanded") == "false":
        button.click()
    expect(button).to_have_attribute("aria-expanded", "true")
    expect(page.locator(other)).to_have_attribute("aria-expanded", "false")


def open_practice(page):
    _open(page, "#practice-tools", "#notation-tools")


def open_notation(page):
    _open(page, "#notation-tools", "#practice-tools")
