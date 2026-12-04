extends Area2D

signal collected

var phase := 0.0

func _ready() -> void:
	add_to_group("collectible")
	body_entered.connect(_on_body_entered)

func _process(delta: float) -> void:
	phase += delta
	position.y += sin(phase * 2.4) * 0.18

func _on_body_entered(body: Node2D) -> void:
	if body.is_in_group("player"):
		collected.emit()
		queue_free()

func _draw() -> void:
	draw_circle(Vector2.ZERO, 14.0, Color("#ffd34e"))
	draw_circle(Vector2.ZERO, 7.0, Color("#fff2a6"))
