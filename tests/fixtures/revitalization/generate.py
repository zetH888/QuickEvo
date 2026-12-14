"""Regenerate the synthetic baseline files with openpyxl 3.1.5."""

import csv
from pathlib import Path

from openpyxl import Workbook


DESTINATION = Path(__file__).resolve().parent
ROUTE_HEADER = ["GODZ", "ADRES", "NAZWA PLACÓWKI"]


def write_xlsx(filename, sheets):
    workbook = Workbook()
    workbook.remove(workbook.active)
    for title, rows in sheets.items():
        sheet = workbook.create_sheet(title)
        for row in rows:
            sheet.append(row)
    workbook.save(DESTINATION / filename)


def main():
    route = [
        ROUTE_HEADER,
        ["07:00", "ul. Fikcyjna 1, 00-000 Miasto Testowe", "LAB Dzika"],
        ["07:20", "ul. Fikcyjna 2, 00-000 Miasto Testowe", "Placówka Testowa Alfa"],
        ["07:35", "ul. Fikcyjna 2, 00-000 Miasto Testowe", "Placówka Testowa Alfa"],
        [None, "ul. Fikcyjna 3, 00-000 Miasto Testowe", "Placówka Na Telefon"],
        ["08:00", "ul. Fikcyjna 4, 00-000 Miasto Testowe", "LAB Wilanów"],
        ["08:20", "ul. Fikcyjna 1, 00-000 Miasto Testowe", "LAB Dzika"],
    ]
    write_xlsx("Trasa 1 poniedziałek.xlsx", {"Trasa": route})
    with (DESTINATION / "Trasa 1 wtorek.csv").open("w", encoding="utf-8", newline="") as file:
        csv.writer(file, lineterminator="\n").writerows([
            ROUTE_HEADER,
            ["09:00", route[2][1], route[2][2]],
            ["09:35", route[1][1], route[1][2]],
        ])

    driver_header = ["IMIĘ I NAZWISKO", 1, 2, 14, 15, 31]
    write_xlsx("GRAFIK GRUDZIEŃ 2026.xlsx", {"Grafik": [
        driver_header,
        ["Alicja Testowa", "1", "Z", "1", "7/G", "1"],
        ["Bartosz Fikcyjny", "A", None, "A", "1", "Z"],
    ]})
    write_xlsx("Kontakty.xlsx", {"Kontakty": [
        ["LP", "PRACOWNIK", "NR TELEFONU", "UWAGI"],
        [1, "Alicja Testowa", "000 000 001", "Koordynator"],
        [2, "Bartosz Fikcyjny", "000 000 002", ""],
    ]})
    write_xlsx("Rejestracje.xlsx", {
        "LISTOPAD 2026": [
            ["IMIĘ I NAZWISKO", 30],
            ["Alicja Testowa", "TEST-000"],
        ],
        "GRUDZIEŃ 2026": [
            driver_header,
            ["Alicja Testowa", "TEST-001", None, "TEST-002", None, "TEST-003"],
            ["Bartosz Fikcyjny", None, None, "TEST-004", "TEST-005", None],
        ],
    })


if __name__ == "__main__":
    main()
