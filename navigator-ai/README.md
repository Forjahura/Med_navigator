# Обработка приказов

Python подготавливает фрагменты приказа и проверяет черновик DeepSeek. Эти команды не меняют публичные правила. Сайт работает независимо от Python.

## Установка и проверка

Из каталога `navigator-ai` с Python 3.11 или новее выполните

```sh
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements-pdf.txt
.venv/bin/python -m unittest discover -s tests
mkdir -p reports
```

Сетевые запросы в тестах заменены локальными ответами.

## Как получить черновик

Для текстового PDF используйте `prepare`. Номер страницы считается с обложки. Укажите путь к локальному документу, номер приказа и официальный адрес публикации.

```sh
.venv/bin/python -m nav_ai prepare --pdf "$PDF" --pages 2 3 \
  --number "$NUMBER" --url "$URL" --out reports/pages.json
```

Для скана № 436н нужна сверенная расшифровка. Готовый [пример одной ячейки](examples/fragments.json) можно использовать сразу. Команды ниже обращаются к DeepSeek. Ключ читается из `DEEPSEEK_API_KEY` или вводится скрыто в терминале. В модель отправляется текст фрагментов.

```sh
.venv/bin/python -m nav_ai models
.venv/bin/python -m nav_ai draft --input examples/fragments.json --out reports/draft.json
```

Код 0 означает успешную подготовку или получение списка моделей. Код 3 означает, что результат требует проверки. Код 2 означает ошибку. Поле `changes` в черновике остаётся пустым. Проверка цитат сама по себе не подтверждает полноту требований и юридическую силу документа.

## Где искать код

- [documents.py](nav_ai/documents.py) читает PDF и JSON, проверяет реквизиты и сохраняет отчёт.
- [client.py](nav_ai/client.py) отвечает за обращения к DeepSeek.
- [draft.py](nav_ai/draft.py) проверяет цитаты и дерево условий. [temporal.py](nav_ai/temporal.py) проверяет сроки и числовые ограничения.
- [snapshot.py](nav_ai/snapshot.py) сохраняет и восстанавливает [локальную выгрузку](../docs/snapshot.md).

[Входная схема](schemas/fragments-v0.1.schema.json) · [Схема отчёта](schemas/draft-report-v0.1.schema.json) · [Экспериментальные команды](../experiments/README.md)
