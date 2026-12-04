extends SceneTree

func _initialize() -> void:
	call_deferred("_run")

func _run() -> void:
	var packed := load("res://scenes/main.tscn") as PackedScene
	assert(packed != null, "main scene must load")
	var instance := packed.instantiate()
	root.add_child(instance)
	await process_frame
	assert(instance.get_node_or_null("Player") != null, "player must spawn")
	assert(get_nodes_in_group("collectible").size() == 6, "six collectibles must spawn")
	assert(instance.get_node_or_null("TouchUI") != null, "touch UI must exist")
	instance.queue_free()
	quit(0)
