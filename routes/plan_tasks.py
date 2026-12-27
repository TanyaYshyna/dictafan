# Deprecated: старая модель plan_tasks заменена на plan_user.
# Эндпоинты заданий теперь живут в routes/assignments.py (см. plans/assignment_model_v2.md).
# Этот blueprint больше не регистрируется в app.py.
import logging

logger = logging.getLogger(__name__)
