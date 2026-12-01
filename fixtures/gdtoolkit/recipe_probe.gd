extends Node
class_name RecipeProbe

func summarize(duration_seconds: float) -> String:
    if duration_seconds <= 0.0:
        return "invalid"
    return "ok"
