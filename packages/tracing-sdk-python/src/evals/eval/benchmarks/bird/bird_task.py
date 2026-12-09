from __future__ import annotations

from enum import Enum


class BirdTask(str, Enum):
    CALIFORNIA_SCHOOLS = "california_schools"
    CARD_GAMES = "card_games"
    CODEBASE_COMMUNITY = "codebase_community"
    DEBIT_CARD_SPECIALIZING = "debit_card_specializing"
    # Deprecated: use DEBIT_CARD_SPECIALIZING.
    DEBIT_CARD_SPECIALITY = "debit_card_specializing"
    EUROPEAN_FOOTBALL_2 = "european_football_2"
    FINANCIAL = "financial"
    FORMULA_1 = "formula_1"
    STUDENT_CLUB = "student_club"
    SUPERHERO = "superhero"
    THROMBOSIS_PREDICTION = "thrombosis_prediction"
    TOXICOLOGY = "toxicology"
