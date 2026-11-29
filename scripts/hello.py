from dataclasses import dataclass
from datetime import datetime


@dataclass
class Greeting:
    name: str
    language: str = "Python"

    def render(self) -> str:
        stamp = datetime.now().strftime("%H:%M")
        return f"[{stamp}] Hello, {self.name}! This is {self.language}."


def main() -> None:
    greeting = Greeting(name="Daymark")
    print(greeting.render())

    values = [x * x for x in range(6)]
    print("Squares:", values)


if __name__ == "__main__":
    main()
