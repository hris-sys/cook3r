from collections.abc import Generator

import pytest
from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app


@pytest.fixture
def client(tmp_path) -> Generator[TestClient, None, None]:
    database_url = f"sqlite:///{tmp_path / 'test.db'}"
    settings = Settings(database_url=database_url, allowed_origins=[])
    with TestClient(create_app(settings=settings)) as test_client:
        yield test_client

