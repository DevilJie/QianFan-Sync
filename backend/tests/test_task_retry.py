"""TaskQueue.retry_task unit tests."""
import asyncio
import sys
from pathlib import Path
from unittest.mock import MagicMock, patch

BACKEND_DIR = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BACKEND_DIR))

from ext_api import task_queue as tq
from ext_api.task_queue import PublishTask, TaskQueue, TaskStatus


def _make_queue():
    q = TaskQueue(max_concurrent=1)
    q._loop = MagicMock()
    q.queue = asyncio.Queue()
    return q


def test_retry_task_resets_fields_requeues_updates_db_and_notifies():
    q = _make_queue()
    task = PublishTask(
        id="task-fail-1",
        batch_id="batch-1",
        platform="抖音",
        platform_type=3,
        status=TaskStatus.FAILED,
        retry_count=2,
        error_message="[发布] 页面已被关闭",
        started_at="2026-12-19T12:00:00",
        finished_at="2026-12-19T12:01:00",
        publish_url="https://stale.example.com",
    )
    q.completed.append(task)
    q._cancelled_ids.add(task.id)

    notifications = []
    q.on_status_change(lambda t: notifications.append((t.id, t.status, t.error_message)))

    scheduled_coros = []

    def fake_run_coroutine_threadsafe(coro, loop):
        scheduled_coros.append((coro, loop))
        coro.close()
        return MagicMock()

    with patch.object(q, "_update_db") as mock_update_db, \
         patch.object(tq.asyncio, "run_coroutine_threadsafe", side_effect=fake_run_coroutine_threadsafe):
        ok = q.retry_task(task.id)

    assert ok is True
    assert task not in q.completed
    assert task.status == TaskStatus.QUEUED
    assert task.retry_count == 0
    assert task.error_message == ""
    assert task.started_at == ""
    assert task.finished_at == ""
    assert task.publish_url == ""
    assert task.id not in q._cancelled_ids
    assert task.id in q._queued_ids
    assert len(scheduled_coros) == 1
    mock_update_db.assert_called_once_with(task)
    assert notifications == [(task.id, TaskStatus.QUEUED, "")]


def test_retry_task_rejects_non_failed_or_missing_task():
    q = _make_queue()
    ok_task = PublishTask(id="task-ok", status=TaskStatus.SUCCESS)
    cancelled_task = PublishTask(id="task-cancel", status=TaskStatus.CANCELLED)
    q.completed.extend([ok_task, cancelled_task])

    with patch.object(q, "_update_db") as mock_update_db:
        assert q.retry_task("task-ok") is False
        assert q.retry_task("task-cancel") is False
        assert q.retry_task("missing") is False

    mock_update_db.assert_not_called()
    assert len(q.completed) == 2
