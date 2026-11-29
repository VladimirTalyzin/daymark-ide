<?php

declare(strict_types=1);

final class HealthController
{
    public function __construct(private readonly string $version)
    {
    }

    public function show(): array
    {
        return [
            'ok' => true,
            'version' => $this->version,
            'time' => date(DATE_ATOM),
        ];
    }
}

$controller = new HealthController('0.1.0');
header('Content-Type: application/json; charset=utf-8');
echo json_encode($controller->show(), JSON_PRETTY_PRINT | JSON_UNESCAPED_UNICODE);
